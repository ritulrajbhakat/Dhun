use crate::db::models::{BeatGridPoint, MeterAnalysis, TempoSegment};

const HOP_MS: usize = 10; // 10 ms hop = 100 Hz onset resolution

pub struct BeatGridGenerator;

impl BeatGridGenerator {
    /// Generates a purely arithmetic (unvalidated) beatgrid prediction from scalar BPM.
    /// Per Stage 2 invariants, point confidence stays capped at unvalidated prediction level (<= 0.35).
    pub fn generate_grid(bpm: f64, downbeat_offset_ms: i64, duration_ms: u64) -> Vec<BeatGridPoint> {
        let beat_interval_ms = (60.0 / bpm.max(60.0)) * 1000.0;
        let total_beats = ((duration_ms as f64 - downbeat_offset_ms as f64) / beat_interval_ms).max(0.0) as i32;

        let mut grid = Vec::with_capacity(total_beats as usize);
        for b in 0..total_beats {
            let offset_ms = downbeat_offset_ms + ((b as f64) * beat_interval_ms).round() as i64;
            let is_downbeat = (b % 4) == 0;
            grid.push(BeatGridPoint {
                beat_number: b + 1,
                time_offset_ms: offset_ms,
                is_downbeat,
                confidence: 0.35,
            });
        }

        grid
    }

    /// Generates an arithmetic variable-tempo, meter-aware timestamped beatgrid prediction
    /// following local `TempoSegment`s (before audio evidence validation).
    pub fn generate_variable_grid(
        tempo_map: &[TempoSegment],
        downbeat_offset_ms: i64,
        beats_per_bar: u8,
        duration_ms: u64,
        fallback_confidence: f64,
    ) -> Vec<BeatGridPoint> {
        let bar_beats = (beats_per_bar.max(2) as i32).min(8);
        if tempo_map.is_empty() || duration_ms == 0 {
            return Vec::new();
        }

        let mut grid = Vec::new();
        let mut cursor_ms = downbeat_offset_ms.max(0) as f64;
        let mut beat_idx: i32 = 0;

        while (cursor_ms as u64) < duration_ms && beat_idx < 4000 {
            let cur_i64 = cursor_ms.round() as i64;
            let seg = tempo_map
                .iter()
                .find(|s| cur_i64 >= s.start_ms && cur_i64 < s.end_ms)
                .or_else(|| tempo_map.last());
            let local_bpm = seg.map(|s| s.bpm).unwrap_or(120.0).clamp(60.0, 200.0);
            let local_conf = seg
                .map(|s| s.confidence)
                .unwrap_or(fallback_confidence)
                .clamp(0.15, 0.50);

            grid.push(BeatGridPoint {
                beat_number: beat_idx + 1,
                time_offset_ms: cur_i64,
                is_downbeat: (beat_idx % bar_beats) == 0,
                confidence: (local_conf * 100.0).round() / 100.0,
            });

            beat_idx += 1;
            cursor_ms += (60.0 / local_bpm) * 1000.0;
        }

        grid
    }
}

/// Result of multi-evidence audio validation comparing predicted beat positions against
/// onset flux, periodicity, bar-level structure, and full-song drift.
#[derive(Debug, Clone)]
pub struct BeatgridValidationOutput {
    pub predicted_beatgrid_ms: Vec<i64>,
    pub validated_beat_grid: Vec<BeatGridPoint>,
    pub beat_timestamps_ms: Vec<i64>,
    pub downbeat_timestamps_ms: Vec<i64>,
    pub validation_tier: String, // "predicted" | "audio_validated" | "verified_bar_structure"
    pub beatgrid_confidence: f64,
    pub downbeat_phase_confirmed: bool,
    pub bar_structure_confirmed: bool,
    pub matched_beat_ratio: f64,
    pub median_residual_ms: f64,
    pub p90_residual_ms: f64,
    pub snapped_beats_count: usize,
    pub onset_agreement_score: f64,
    pub periodicity_consistency: f64,
    pub drift_stability_score: f64,
}

struct OnsetEnvelope {
    low_rms: Vec<f64>,
    mid_rms: Vec<f64>,
    full_rms: Vec<f64>,
    flux: Vec<f64>,
    local_base_flux: Vec<f64>,
    global_median_rms: f64,
    global_avg_flux: f64,
}

struct BeatEvaluation {
    validated_grid: Vec<BeatGridPoint>,
    beat_timestamps_ms: Vec<i64>,
    downbeat_timestamps_ms: Vec<i64>,
    active_abs_residuals_ms: Vec<f64>,
    active_signed_residuals_ms: Vec<f64>,
    matched_active_count: usize,
    active_beats_count: usize,
    quiet_beats_count: usize,
    onset_agreement_score: f64,
    snapped_beats_count: usize,
}

pub struct BeatGridValidator;

impl BeatGridValidator {
    /// Audits a predicted beatgrid against multi-band onset strength, tempo periodicity,
    /// bar-level downbeat accents, and full-track drift. Never self-promotes weak or mismatched grids.
    pub fn validate_beatgrid(
        samples: &[f32],
        sample_rate: u32,
        duration_ms: u64,
        predicted_grid: &[BeatGridPoint],
        tempo_map: &[TempoSegment],
        meter: &MeterAnalysis,
        downbeat_confidence: f64,
        tempo_drift_bpm: f64,
    ) -> BeatgridValidationOutput {
        let predicted_beatgrid_ms: Vec<i64> =
            predicted_grid.iter().map(|b| b.time_offset_ms).collect();

        if samples.len() < (sample_rate as usize) * 4 || predicted_grid.len() < 4 {
            return BeatgridValidationOutput {
                predicted_beatgrid_ms: predicted_beatgrid_ms.clone(),
                validated_beat_grid: predicted_grid
                    .iter()
                    .map(|b| BeatGridPoint {
                        confidence: b.confidence.min(0.35),
                        ..b.clone()
                    })
                    .collect(),
                beat_timestamps_ms: predicted_beatgrid_ms,
                downbeat_timestamps_ms: predicted_grid
                    .iter()
                    .filter(|b| b.is_downbeat)
                    .map(|b| b.time_offset_ms)
                    .collect(),
                validation_tier: "predicted".to_string(),
                beatgrid_confidence: 0.25,
                downbeat_phase_confirmed: false,
                bar_structure_confirmed: false,
                matched_beat_ratio: 0.0,
                median_residual_ms: 100.0,
                p90_residual_ms: 100.0,
                snapped_beats_count: 0,
                onset_agreement_score: 0.0,
                periodicity_consistency: 0.0,
                drift_stability_score: 0.5,
            };
        }

        let env = Self::compute_multiband_onset_envelope(samples, sample_rate);
        let periodicity_consistency =
            Self::measure_periodicity_consistency(&env, &predicted_beatgrid_ms);
        let eval = Self::evaluate_beats_and_snap(
            &env,
            predicted_grid,
            duration_ms,
            periodicity_consistency,
        );

        let active_match_ratio = if eval.active_beats_count > 0 {
            eval.matched_active_count as f64 / eval.active_beats_count as f64
        } else {
            0.0
        };
        // Credit quiet breakdown/vocal-only passages only when surrounding active beats & periodicity agree
        let quiet_credited = if active_match_ratio >= 0.50 && periodicity_consistency >= 0.45 {
            eval.quiet_beats_count
        } else {
            0
        };
        let matched_beat_ratio = ((eval.matched_active_count + quiet_credited) as f64
            / predicted_grid.len().max(1) as f64)
            .clamp(0.0, 1.0);

        let (median_residual_ms, p90_residual_ms) = if eval.active_abs_residuals_ms.len() >= 3 {
            let mut sorted = eval.active_abs_residuals_ms.clone();
            sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let med = sorted[sorted.len() / 2];
            let p90_idx = ((sorted.len() as f64 * 0.90).floor() as usize).min(sorted.len() - 1);
            (med, sorted[p90_idx])
        } else {
            (100.0, 100.0)
        };

        let drift_stability_score = Self::compute_drift_stability(
            &eval.active_signed_residuals_ms,
            tempo_drift_bpm,
            tempo_map.len(),
        );

        let (downbeat_phase_confirmed, bar_structure_confirmed) = Self::verify_bar_structure(
            &env,
            &eval.beat_timestamps_ms,
            meter,
            downbeat_confidence,
            eval.onset_agreement_score,
            periodicity_consistency,
        );

        let residual_tightness = (1.0 - (median_residual_ms / 85.0)).clamp(0.0, 1.0);
        let beatgrid_confidence = ((matched_beat_ratio * 0.30
            + eval.onset_agreement_score * 0.25
            + periodicity_consistency * 0.20
            + residual_tightness * 0.15
            + drift_stability_score * 0.10)
            * 100.0)
            .round()
            / 100.0;
        let beatgrid_confidence = beatgrid_confidence.clamp(0.15, 0.98);

        let validation_tier = if matched_beat_ratio >= 0.55
            && eval.onset_agreement_score >= 0.45
            && periodicity_consistency >= 0.50
            && median_residual_ms <= 45.0
            && bar_structure_confirmed
            && downbeat_phase_confirmed
            && beatgrid_confidence >= 0.65
        {
            "verified_bar_structure"
        } else if matched_beat_ratio >= 0.40
            && eval.onset_agreement_score >= 0.35
            && periodicity_consistency >= 0.40
            && beatgrid_confidence >= 0.48
        {
            "audio_validated"
        } else {
            "predicted"
        }
        .to_string();

        BeatgridValidationOutput {
            predicted_beatgrid_ms,
            validated_beat_grid: eval.validated_grid,
            beat_timestamps_ms: eval.beat_timestamps_ms,
            downbeat_timestamps_ms: eval.downbeat_timestamps_ms,
            validation_tier,
            beatgrid_confidence,
            downbeat_phase_confirmed,
            bar_structure_confirmed,
            matched_beat_ratio: (matched_beat_ratio * 1000.0).round() / 1000.0,
            median_residual_ms: (median_residual_ms * 10.0).round() / 10.0,
            p90_residual_ms: (p90_residual_ms * 10.0).round() / 10.0,
            snapped_beats_count: eval.snapped_beats_count,
            onset_agreement_score: (eval.onset_agreement_score * 1000.0).round() / 1000.0,
            periodicity_consistency: (periodicity_consistency * 1000.0).round() / 1000.0,
            drift_stability_score: (drift_stability_score * 1000.0).round() / 1000.0,
        }
    }

    fn compute_multiband_onset_envelope(samples: &[f32], sample_rate: u32) -> OnsetEnvelope {
        let total_frames = samples.len() / 2;
        let sr = sample_rate.max(8000) as f64;
        let hop_frames = ((sample_rate as usize * HOP_MS) / 1000).max(1);
        let num_hops = total_frames / hop_frames;

        let dt = 1.0 / sr;
        let lp_180 = (dt / (1.0 / (2.0 * std::f64::consts::PI * 180.0) + dt)).clamp(0.001, 0.5);
        let lp_2400 = (dt / (1.0 / (2.0 * std::f64::consts::PI * 2400.0) + dt)).clamp(0.01, 0.85);

        let mut low_rms = Vec::with_capacity(num_hops);
        let mut mid_rms = Vec::with_capacity(num_hops);
        let mut high_rms = Vec::with_capacity(num_hops);
        let mut full_rms = Vec::with_capacity(num_hops);

        // Pre-pass: run continuous filter across samples so each 20ms Hann-windowed hop (10ms step)
        // captures true amplitude modulation without rectangular-window sine ripple or filter-edge artifacts.
        let win_frames = (hop_frames * 2).min(total_frames).max(1);
        let mut hann = Vec::with_capacity(win_frames);
        let mut hann_energy_sum = 0.0f64;
        for i in 0..win_frames {
            let w = 0.5 * (1.0 - (2.0 * std::f64::consts::PI * i as f64 / win_frames as f64).cos());
            hann.push(w);
            hann_energy_sum += w * w;
        }
        let hann_norm = hann_energy_sum.max(1e-9);

        let mut f_low = Vec::with_capacity(total_frames);
        let mut f_mid = Vec::with_capacity(total_frames);
        let mut f_high = Vec::with_capacity(total_frames);
        let mut f_mono = Vec::with_capacity(total_frames);
        let mut s_low = 0.0f64;
        let mut s_mid = 0.0f64;
        for f in 0..total_frames {
            let m = 0.5 * (samples[f * 2] as f64 + samples[f * 2 + 1] as f64);
            s_low += lp_180 * (m - s_low);
            s_mid += lp_2400 * (m - s_mid);
            f_low.push(s_low);
            f_mid.push(s_mid - s_low);
            f_high.push(m - s_mid);
            f_mono.push(m);
        }

        for h in 0..num_hops {
            let start = h * hop_frames;
            let end = (start + win_frames).min(total_frames);
            let mut acc_low = 0.0f64;
            let mut acc_mid = 0.0f64;
            let mut acc_high = 0.0f64;
            let mut acc_full = 0.0f64;

            for (k, f) in (start..end).enumerate() {
                let w2 = hann[k] * hann[k];
                acc_low += w2 * f_low[f] * f_low[f];
                acc_mid += w2 * f_mid[f] * f_mid[f];
                acc_high += w2 * f_high[f] * f_high[f];
                acc_full += w2 * f_mono[f] * f_mono[f];
            }

            low_rms.push((acc_low / hann_norm).sqrt());
            mid_rms.push((acc_mid / hann_norm).sqrt());
            high_rms.push((acc_high / hann_norm).sqrt());
            full_rms.push((acc_full / hann_norm).sqrt());
        }

        let mut flux = vec![0.0f64; num_hops];
        for h in 4..num_hops {
            // Balanced low/mid/high half-wave flux supports kick-driven club tracks,
            // acoustic guitar/piano strums (mid), and dandiya/percussion plucks (high).
            let dl = (low_rms[h] - low_rms[h - 1]).max(0.0);
            let dm = (mid_rms[h] - mid_rms[h - 1]).max(0.0);
            let dh = (high_rms[h] - high_rms[h - 1]).max(0.0);
            flux[h] = 1.20 * dl + 1.05 * dm + 0.75 * dh;
        }

        // O(N) sliding 1-second local mean baseline (+-50 hops)
        let mut prefix = Vec::with_capacity(num_hops + 1);
        prefix.push(0.0f64);
        for &v in &flux {
            prefix.push(prefix.last().copied().unwrap_or(0.0) + v);
        }
        let mut local_base_flux = Vec::with_capacity(num_hops);
        for h in 0..num_hops {
            let lo = h.saturating_sub(50);
            let hi = (h + 51).min(num_hops);
            local_base_flux.push((prefix[hi] - prefix[lo]) / (hi - lo).max(1) as f64);
        }

        let mut sorted_rms = full_rms.clone();
        sorted_rms.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let global_median_rms = sorted_rms
            .get(sorted_rms.len() / 2)
            .copied()
            .unwrap_or(0.0);
        let global_avg_flux = if num_hops > 0 {
            flux.iter().sum::<f64>() / num_hops as f64
        } else {
            0.0
        };

        OnsetEnvelope {
            low_rms,
            mid_rms,
            full_rms,
            flux,
            local_base_flux,
            global_median_rms,
            global_avg_flux,
        }
    }

    fn measure_periodicity_consistency(env: &OnsetEnvelope, predicted_ms: &[i64]) -> f64 {
        if predicted_ms.len() < 4 || env.flux.len() < 80 || env.global_avg_flux < 1e-6 {
            return 0.0;
        }
        // Flat continuous drones / steady tones have near-zero onset modulation relative to RMS energy
        if env.global_avg_flux < env.global_median_rms * 0.012 {
            return 0.0;
        }

        let mut intervals: Vec<f64> = predicted_ms
            .windows(2)
            .map(|w| (w[1] - w[0]) as f64)
            .filter(|&d| d > 250.0 && d < 1200.0)
            .collect();
        if intervals.is_empty() {
            return 0.0;
        }
        intervals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let median_beat_ms = intervals[intervals.len() / 2];
        let lag_1x = (median_beat_ms / HOP_MS as f64).round() as usize;
        if lag_1x < 10 || lag_1x * 2 + 4 >= env.flux.len() {
            return 0.0;
        }

        // Smooth flux with 3-tap binomial [0.25, 0.5, 0.25] (~25ms tolerance for human groove micro-timing)
        // and use true zero-mean autocorrelation so uncorrelated off-lags cancel near 0.
        let mut smoothed = vec![0.0f64; env.flux.len()];
        for i in 0..env.flux.len() {
            let prev = if i > 0 { env.flux[i - 1] } else { env.flux[i] };
            let next = if i + 1 < env.flux.len() { env.flux[i + 1] } else { env.flux[i] };
            smoothed[i] = 0.25 * prev + 0.50 * env.flux[i] + 0.25 * next;
        }
        let s_mean = smoothed.iter().sum::<f64>() / smoothed.len().max(1) as f64;
        let centered: Vec<f64> = smoothed.iter().map(|v| v - s_mean).collect();
        let energy: f64 = centered.iter().map(|v| v * v).sum();
        if energy < 1e-8 {
            return 0.0;
        }

        let autocorr_window = |target_lag: usize, radius: usize| -> f64 {
            let mut best = f64::NEG_INFINITY;
            for lag in target_lag.saturating_sub(radius)..=(target_lag + radius) {
                if lag == 0 || lag >= centered.len() {
                    continue;
                }
                let mut sum = 0.0;
                for i in 0..(centered.len() - lag) {
                    sum += centered[i] * centered[i + lag];
                }
                let val = sum / energy;
                if val > best {
                    best = val;
                }
            }
            best.max(0.0)
        };

        let c_1x = autocorr_window(lag_1x, 3);
        let c_2x = autocorr_window(lag_1x * 2, 4);
        let c_off_a = autocorr_window(((lag_1x as f64) * 0.68).round() as usize, 1);
        let c_off_b = autocorr_window(((lag_1x as f64) * 1.37).round() as usize, 1);
        let off_baseline = ((c_off_a + c_off_b) * 0.5).max(0.0);

        let pulse_strength = c_1x.max(c_2x * 0.92).max(0.0);
        let contrast_ratio = if off_baseline > 1e-4 {
            ((pulse_strength / off_baseline) - 1.0).clamp(0.0, 4.0) / 3.0
        } else if pulse_strength > 0.02 {
            1.0
        } else {
            0.0
        };

        (pulse_strength * 1.65 * 0.55 + contrast_ratio * 0.45).clamp(0.0, 1.0)
    }

    fn evaluate_beats_and_snap(
        env: &OnsetEnvelope,
        predicted_grid: &[BeatGridPoint],
        duration_ms: u64,
        periodicity_consistency: f64,
    ) -> BeatEvaluation {
        let num_hops = env.flux.len();
        let mut validated_grid = Vec::with_capacity(predicted_grid.len());
        let mut beat_timestamps_ms = Vec::with_capacity(predicted_grid.len());
        let mut downbeat_timestamps_ms = Vec::new();
        let mut active_abs_residuals_ms = Vec::new();
        let mut active_signed_residuals_ms = Vec::new();
        let mut matched_active_count = 0usize;
        let mut active_beats_count = 0usize;
        let mut quiet_beats_count = 0usize;
        let mut onset_score_sum = 0.0f64;
        let mut snapped_beats_count = 0usize;
        let mut prev_validated_ms: Option<i64> = None;

        for (idx, pt) in predicted_grid.iter().enumerate() {
            let pred_ms = pt.time_offset_ms;
            let beat_period_ms = if idx + 1 < predicted_grid.len() {
                (predicted_grid[idx + 1].time_offset_ms - pred_ms) as f64
            } else if idx > 0 {
                (pred_ms - predicted_grid[idx - 1].time_offset_ms) as f64
            } else {
                500.0
            }
            .clamp(300.0, 1000.0);

            let hop_idx = ((pred_ms.max(0) as usize) / HOP_MS).min(num_hops.saturating_sub(1));
            let local_rms = env.full_rms[hop_idx];
            let local_base = env.local_base_flux[hop_idx];
            let is_quiet = env.global_median_rms > 1e-5
                && local_rms < env.global_median_rms * 0.30
                && local_base < env.global_avg_flux * 0.25;

            if is_quiet || (pred_ms as u64) >= duration_ms {
                quiet_beats_count += 1;
                let kept_conf = if periodicity_consistency >= 0.45 {
                    0.62
                } else {
                    0.30
                };
                validated_grid.push(BeatGridPoint {
                    beat_number: pt.beat_number,
                    time_offset_ms: pred_ms,
                    is_downbeat: pt.is_downbeat,
                    confidence: kept_conf,
                });
                beat_timestamps_ms.push(pred_ms);
                if pt.is_downbeat {
                    downbeat_timestamps_ms.push(pred_ms);
                }
                prev_validated_ms = Some(pred_ms);
                continue;
            }

            active_beats_count += 1;
            let snap_tol_ms = (beat_period_ms * 0.08).clamp(18.0, 38.0);
            let match_tol_ms = (beat_period_ms * 0.14).clamp(55.0, 110.0);
            let wide_hops = ((match_tol_ms / HOP_MS as f64).ceil() as usize).max(2);
            let tight_hops = ((snap_tol_ms / HOP_MS as f64).ceil() as usize).max(1);

            let lo = hop_idx.saturating_sub(wide_hops);
            let hi = (hop_idx + wide_hops).min(num_hops.saturating_sub(1));
            let tight_lo = hop_idx.saturating_sub(tight_hops);
            let tight_hi = (hop_idx + tight_hops).min(num_hops.saturating_sub(1));

            let (tight_hop, tight_flux) = Self::find_peak_hop(&env.flux, tight_lo, tight_hi, hop_idx);
            let (wide_hop, wide_flux) = Self::find_peak_hop(&env.flux, lo, hi, hop_idx);

            let (chosen_hop, chosen_flux) = if wide_flux > tight_flux * 1.35 {
                (wide_hop, wide_flux)
            } else {
                (tight_hop, tight_flux)
            };

            let peak_ms = (chosen_hop * HOP_MS) as i64;
            let signed_res_ms = (peak_ms - pred_ms) as f64;
            let abs_res_ms = signed_res_ms.abs();
            // Minimum physically meaningful onset modulation relative to local RMS energy
            // (prevents 10ms framing ripple on constant tones from posing as beat transients)
            let min_audible_flux = (local_rms * 0.035).max(1e-4);
            let prominence = chosen_flux / local_base.max(min_audible_flux);

            active_abs_residuals_ms.push(abs_res_ms);
            active_signed_residuals_ms.push(signed_res_ms);

            let is_evidence_supported =
                chosen_flux >= min_audible_flux && prominence >= 1.25 && abs_res_ms <= match_tol_ms;
            if is_evidence_supported {
                matched_active_count += 1;
                let prox = (1.0 - (abs_res_ms / (match_tol_ms * 1.35))).clamp(0.20, 1.0);
                onset_score_sum += prox;
            }

            // Conditional snap ONLY when periodicity + strong prominence + tight window + interval sanity hold
            let can_snap = periodicity_consistency >= 0.45
                && prominence >= 1.55
                && abs_res_ms <= snap_tol_ms
                && abs_res_ms > 0.0
                && prev_validated_ms
                    .map(|p| {
                        let gap = (peak_ms - p) as f64;
                        gap >= beat_period_ms * 0.85 && gap <= beat_period_ms * 1.15
                    })
                    .unwrap_or(true);

            let final_ms = if can_snap {
                snapped_beats_count += 1;
                peak_ms
            } else {
                pred_ms
            };

            let beat_conf = if is_evidence_supported {
                ((0.55 + (prominence - 1.25).clamp(0.0, 1.0) * 0.25) * (1.0 - abs_res_ms / 180.0))
                    .clamp(0.45, 0.96)
            } else {
                0.28
            };

            validated_grid.push(BeatGridPoint {
                beat_number: pt.beat_number,
                time_offset_ms: final_ms,
                is_downbeat: pt.is_downbeat,
                confidence: (beat_conf * 100.0).round() / 100.0,
            });
            beat_timestamps_ms.push(final_ms);
            if pt.is_downbeat {
                downbeat_timestamps_ms.push(final_ms);
            }
            prev_validated_ms = Some(final_ms);
        }

        let onset_agreement_score = if active_beats_count > 0 {
            (onset_score_sum / active_beats_count as f64).clamp(0.0, 1.0)
        } else {
            0.0
        };

        BeatEvaluation {
            validated_grid,
            beat_timestamps_ms,
            downbeat_timestamps_ms,
            active_abs_residuals_ms,
            active_signed_residuals_ms,
            matched_active_count,
            active_beats_count,
            quiet_beats_count,
            onset_agreement_score,
            snapped_beats_count,
        }
    }

    fn find_peak_hop(flux: &[f64], lo: usize, hi: usize, center: usize) -> (usize, f64) {
        let mut best_h = center;
        let mut best_val = -1.0f64;
        for h in lo..=hi {
            let v = flux[h];
            if v > best_val
                || ((v - best_val).abs() < 1e-9 && h.abs_diff(center) < best_h.abs_diff(center))
            {
                best_val = v;
                best_h = h;
            }
        }
        (best_h, best_val.max(0.0))
    }

    fn verify_bar_structure(
        env: &OnsetEnvelope,
        beat_timestamps_ms: &[i64],
        meter: &MeterAnalysis,
        downbeat_confidence: f64,
        onset_agreement_score: f64,
        periodicity_consistency: f64,
    ) -> (bool, bool) {
        let bpb = (meter.beats_per_bar as usize).clamp(3, 6);
        let num_hops = env.flux.len();
        if beat_timestamps_ms.len() < bpb * 4 || num_hops == 0 {
            return (false, false);
        }

        let mut slot_flux = vec![0.0f64; bpb];
        let mut slot_low = vec![0.0f64; bpb];
        let mut slot_counts = vec![0usize; bpb];

        for (idx, &ms) in beat_timestamps_ms.iter().enumerate() {
            let hop = ((ms.max(0) as usize) / HOP_MS).min(num_hops.saturating_sub(1));
            if env.full_rms[hop] < env.global_median_rms * 0.25 {
                continue;
            }
            let lo = hop.saturating_sub(2);
            let hi = (hop + 5).min(num_hops.saturating_sub(1));
            let (_, max_f) = Self::find_peak_hop(&env.flux, lo, hi, hop);
            let max_l = env.low_rms[lo..=hi]
                .iter()
                .copied()
                .fold(0.0f64, f64::max);
            let slot = idx % bpb;
            slot_flux[slot] += max_f;
            slot_low[slot] += max_l;
            slot_counts[slot] += 1;
        }

        let min_bars = slot_counts.iter().copied().min().unwrap_or(0);
        if min_bars < 4 {
            return (false, false);
        }

        let slot_mean_flux: Vec<f64> = slot_flux
            .iter()
            .zip(&slot_counts)
            .map(|(s, c)| s / (*c).max(1) as f64)
            .collect();
        let slot_mean_low: Vec<f64> = slot_low
            .iter()
            .zip(&slot_counts)
            .map(|(s, c)| s / (*c).max(1) as f64)
            .collect();

        let other_flux_mean =
            slot_mean_flux[1..].iter().sum::<f64>() / (bpb - 1).max(1) as f64;
        let other_low_mean =
            slot_mean_low[1..].iter().sum::<f64>() / (bpb - 1).max(1) as f64;

        let flux_ratio = slot_mean_flux[0] / (other_flux_mean + 1e-6);
        let low_ratio = slot_mean_low[0] / (other_low_mean + 1e-6);
        let downbeat_accent = flux_ratio.max(low_ratio);
        let has_modulation = env.global_avg_flux >= env.global_median_rms * 0.012;

        // Downbeat phase is confirmed only when bar start (beat 0) measurably carries stronger accent
        // recurrence across active bars alongside strong onset and downbeat evidence.
        let downbeat_phase_confirmed = has_modulation
            && downbeat_confidence >= 0.50
            && onset_agreement_score >= 0.40
            && (downbeat_accent >= 1.05 || (downbeat_confidence >= 0.70 && flux_ratio >= 1.02));

        let bar_structure_confirmed = downbeat_phase_confirmed
            && meter.meter_label != "uncertain"
            && meter.confidence >= 0.52
            && periodicity_consistency >= 0.48;

        (downbeat_phase_confirmed, bar_structure_confirmed)
    }

    fn compute_drift_stability(
        signed_residuals_ms: &[f64],
        tempo_drift_bpm: f64,
        _segments: usize,
    ) -> f64 {
        let seg_penalty = (tempo_drift_bpm / 14.0).clamp(0.0, 0.35);
        if signed_residuals_ms.len() < 12 {
            return (1.0 - seg_penalty).clamp(0.25, 1.0);
        }
        let third = signed_residuals_ms.len() / 3;
        let early_mean =
            signed_residuals_ms[..third].iter().sum::<f64>() / third.max(1) as f64;
        let late_slice = &signed_residuals_ms[signed_residuals_ms.len() - third..];
        let late_mean = late_slice.iter().sum::<f64>() / late_slice.len().max(1) as f64;
        let drift_delta_ms = (late_mean - early_mean).abs();
        let residual_drift_penalty = (drift_delta_ms / 110.0).clamp(0.0, 0.35);

        (1.0 - seg_penalty - residual_drift_penalty).clamp(0.20, 1.0)
    }
}

#[cfg(test)]
mod stage2_beatgrid_tests {
    use super::*;

    fn synth_beat_track(
        bpm: f64,
        duration_sec: f64,
        sample_rate: u32,
        kick_freq: f64,
        kick_amp: f64,
        chord_amp: f64,
        breakdown_range_sec: Option<(f64, f64)>,
        offset_ms: f64,
    ) -> Vec<f32> {
        let total_frames = (duration_sec * sample_rate as f64) as usize;
        let mut samples = vec![0.0f32; total_frames * 2];
        let beat_sec = 60.0 / bpm;
        let total_beats = (duration_sec / beat_sec) as usize;

        for b in 0..total_beats {
            let t_sec = b as f64 * beat_sec + (offset_ms / 1000.0);
            if let Some((bd_start, bd_end)) = breakdown_range_sec {
                if t_sec >= bd_start && t_sec <= bd_end {
                    // Sparse vocal-like sustained pad during breakdown without percussion
                    let start_f = (t_sec * sample_rate as f64) as usize;
                    let len_f = (beat_sec * 0.8 * sample_rate as f64) as usize;
                    for i in 0..len_f {
                        let f = start_f + i;
                        if f >= total_frames {
                            break;
                        }
                        let v = (0.04 * (2.0 * std::f64::consts::PI * 330.0 * (i as f64 / sample_rate as f64)).sin()) as f32;
                        samples[f * 2] += v;
                        samples[f * 2 + 1] += v;
                    }
                    continue;
                }
            }

            let start_f = (t_sec.max(0.0) * sample_rate as f64) as usize;
            let hit_frames = (0.12 * sample_rate as f64) as usize;
            let bar_pos = b % 4;
            let bar_boost = if bar_pos == 0 { 1.45 } else { 1.0 };

            for i in 0..hit_frames {
                let f = start_f + i;
                if f >= total_frames {
                    break;
                }
                let dt = i as f64 / sample_rate as f64;
                let decay = (-dt * 28.0).exp();
                let low = kick_amp * bar_boost * decay * (2.0 * std::f64::consts::PI * kick_freq * dt).sin();
                // Acoustic mid-band chord / strum attack for non-kick-heavy tracks
                let chord = chord_amp
                    * bar_boost
                    * (-dt * 18.0).exp()
                    * (2.0 * std::f64::consts::PI * 440.0 * dt).sin();
                let v = (low + chord) as f32;
                samples[f * 2] += v;
                samples[f * 2 + 1] += v;
            }
        }
        samples
    }

    #[test]
    fn predicted_grid_never_self_promotes_without_audio_evidence() {
        let sr = 44100u32;
        let duration_ms = 20_000u64;
        // Pure constant 220 Hz drone: zero beats, zero rhythmic onsets
        let total_frames = (20.0 * sr as f64) as usize;
        let mut drone = vec![0.0f32; total_frames * 2];
        for f in 0..total_frames {
            let v = (0.25 * (2.0 * std::f64::consts::PI * 220.0 * (f as f64 / sr as f64)).sin()) as f32;
            drone[f * 2] = v;
            drone[f * 2 + 1] = v;
        }

        let pred = BeatGridGenerator::generate_grid(128.0, 0, duration_ms);
        assert!(pred.iter().all(|b| b.confidence <= 0.35));

        let meter = MeterAnalysis {
            beats_per_bar: 4,
            meter_label: "4/4".to_string(),
            confidence: 0.80,
        };
        let tmap = vec![TempoSegment {
            start_ms: 0,
            end_ms: duration_ms as i64,
            bpm: 128.0,
            confidence: 0.85,
        }];
        let res = BeatGridValidator::validate_beatgrid(&drone, sr, duration_ms, &pred, &tmap, &meter, 0.85, 0.0);
        assert_eq!(
            res.validation_tier, "predicted",
            "Constant drone should stay 'predicted'; got matched={:.3} onset={:.3} period={:.3} med_res={:.1}ms conf={:.2}",
            res.matched_beat_ratio, res.onset_agreement_score, res.periodicity_consistency, res.median_residual_ms, res.beatgrid_confidence
        );
        assert!(!res.downbeat_phase_confirmed);
        assert!(!res.bar_structure_confirmed);
        assert!(res.beatgrid_confidence < 0.45);
    }

    #[test]
    fn verifies_aligned_club_track_and_acoustic_midband_track_with_breakdown() {
        let sr = 44100u32;
        let duration_ms = 24_000u64;
        let meter = MeterAnalysis {
            beats_per_bar: 4,
            meter_label: "4/4".to_string(),
            confidence: 0.86,
        };
        let tmap = vec![TempoSegment {
            start_ms: 0,
            end_ms: duration_ms as i64,
            bpm: 128.0,
            confidence: 0.90,
        }];
        let pred = BeatGridGenerator::generate_variable_grid(&tmap, 0, 4, duration_ms, 0.4);

        // 1. Standard kick-driven 128 BPM track with +18 ms micro-offset (tests snapping + bar structure)
        let club_audio = synth_beat_track(128.0, 24.0, sr, 65.0, 0.70, 0.15, None, 18.0);
        let club_res = BeatGridValidator::validate_beatgrid(&club_audio, sr, duration_ms, &pred, &tmap, &meter, 0.88, 0.5);
        assert_eq!(club_res.validation_tier, "verified_bar_structure");
        assert!(club_res.downbeat_phase_confirmed);
        assert!(club_res.bar_structure_confirmed);
        assert!(club_res.matched_beat_ratio >= 0.75);
        assert!(club_res.median_residual_ms <= 30.0);
        assert!(club_res.snapped_beats_count > 5);
        assert!(club_res.beatgrid_confidence >= 0.75);

        // 2. Acoustic mid-band strum track (ZERO kick energy) with a 4-second quiet breakdown gap
        let acoustic_audio = synth_beat_track(128.0, 24.0, sr, 65.0, 0.0, 0.65, Some((10.0, 14.0)), 0.0);
        let ac_res = BeatGridValidator::validate_beatgrid(&acoustic_audio, sr, duration_ms, &pred, &tmap, &meter, 0.82, 0.8);
        assert!(
            matches!(ac_res.validation_tier.as_str(), "audio_validated" | "verified_bar_structure"),
            "Acoustic non-kick groove should validate fairly, got tier={} conf={} matched={}",
            ac_res.validation_tier,
            ac_res.beatgrid_confidence,
            ac_res.matched_beat_ratio
        );
        assert!(ac_res.matched_beat_ratio >= 0.65);

        // 3. Deliberate tempo mismatch (predicted 95 BPM against 128 BPM audio) stays unverified
        let wrong_grid = BeatGridGenerator::generate_grid(95.0, 0, duration_ms);
        let mismatch = BeatGridValidator::validate_beatgrid(&club_audio, sr, duration_ms, &wrong_grid, &tmap, &meter, 0.88, 0.5);
        assert_ne!(mismatch.validation_tier, "verified_bar_structure");
        assert!(mismatch.beatgrid_confidence < club_res.beatgrid_confidence);
    }
}


