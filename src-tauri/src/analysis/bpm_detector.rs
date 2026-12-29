use std::sync::Arc;
use crate::db::models::{MeterAnalysis, TempoSegment};

#[derive(Debug, Clone)]
pub struct RhythmAnalysisResult {
    pub kick_presence: f64,
    pub snare_clap_presence: f64,
    pub hihat_presence: f64,
    pub syncopation_index: f64,
    pub rhythmic_pattern_detected: String,
    pub rhythm_confidence: f64,
    pub alternative_bpms: Vec<f64>,
}

pub struct BpmDetector;

impl BpmDetector {
    /// Internal helper: detects local BPM & confidence for a slice of interleaved stereo frames.
    fn detect_bpm_for_frame_range(
        samples: &[f32],
        start_frame: usize,
        end_frame: usize,
        sample_rate: u32,
    ) -> (f64, f64) {
        let frames = end_frame.saturating_sub(start_frame);
        let window_size = ((sample_rate as usize * 20) / 1000).max(1);
        let num_windows = (frames / window_size).min(3000);
        if num_windows < 80 {
            return (120.0, 0.25);
        }

        let mut envelope = Vec::with_capacity(num_windows);
        for w in 0..num_windows {
            let base = (start_frame + w * window_size) * 2;
            let mut sum_sq = 0.0f32;
            for i in 0..window_size {
                let idx = base + i * 2;
                if idx + 1 >= samples.len() {
                    break;
                }
                let l = samples[idx];
                let r = samples[idx + 1];
                sum_sq += l * l + r * r;
            }
            envelope.push((sum_sq / window_size as f32).sqrt());
        }

        let mut onsets = Vec::with_capacity(num_windows);
        for i in 1..num_windows {
            let diff = envelope[i] - envelope[i - 1];
            onsets.push(if diff > 0.0 { diff } else { 0.0 });
        }

        let min_bpm: f64 = 64.0;
        let max_bpm: f64 = 185.0;
        let fps: f64 = 50.0; // 20ms hop -> 50 Hz
        let min_lag = (fps * 60.0 / max_bpm).round() as usize;
        let max_lag = ((fps * 60.0 / min_bpm).round() as usize).min(onsets.len().saturating_sub(2));
        if max_lag <= min_lag {
            return (120.0, 0.25);
        }

        let n = onsets.len();
        let mut norm_corrs = vec![0.0f32; max_lag + 1];
        let mut total_corr = 0.0f32;
        let mut max_raw_corr = 0.0f32;
        for lag in min_lag..=max_lag {
            let mut corr = 0.0f32;
            let limit = n - lag;
            for i in 0..limit {
                corr += onsets[i] * onsets[i + lag];
            }
            let norm_corr = if limit > 0 { corr / limit as f32 } else { 0.0 };
            norm_corrs[lag] = norm_corr;
            total_corr += norm_corr;
            if norm_corr > max_raw_corr {
                max_raw_corr = norm_corr;
            }
        }

        // V4: Comb-weighted harmonic scoring + gentle perceptual dance-tempo prior (~120 BPM, sigma 42)
        // prevents pure half-time (68 vs 136) and double-time (176 vs 88) octave misclassifications
        // while preserving true slow ballads (~75–90) and fast Punjabi/bhangra tracks (~140–170).
        let mut best_lag = min_lag;
        let mut best_score = 0.0f64;
        for lag in min_lag..=max_lag {
            let cand_bpm = (fps * 60.0 / lag as f64).clamp(min_bpm, max_bpm);
            let mut h_score = norm_corrs[lag] as f64;
            let l2 = lag * 2;
            if l2 < norm_corrs.len() {
                h_score += 0.35 * norm_corrs[l2] as f64;
            }
            let lh = lag / 2;
            if lh >= min_lag {
                h_score += 0.20 * norm_corrs[lh] as f64;
            }
            // Log-BPM Gaussian prior centered at 122 BPM (mild weighting so strong real tempos always win)
            let oct_dist = (cand_bpm / 122.0).log2();
            let prior = (-0.5 * (oct_dist / 0.58).powi(2)).exp();
            let weighted = h_score * (0.72 + 0.28 * prior);
            if weighted > best_score {
                best_score = weighted;
                best_lag = lag;
            }
        }

        let mut bpm: f64 = (fps * 60.0 / best_lag as f64).clamp(min_bpm, max_bpm);
        // Check explicit half/double octave if the harmonic neighbor holds nearly equal raw energy
        let double_lag = best_lag / 2;
        if bpm < 84.0 && double_lag >= min_lag && norm_corrs[double_lag] >= norm_corrs[best_lag] * 0.82 {
            bpm = (fps * 60.0 / double_lag as f64).clamp(min_bpm, max_bpm);
        }
        let half_lag = best_lag * 2;
        if bpm > 168.0 && half_lag < norm_corrs.len() && norm_corrs[half_lag] >= norm_corrs[best_lag] * 0.90 {
            bpm = (fps * 60.0 / half_lag as f64).clamp(min_bpm, max_bpm);
        }
        // Reject 4/3 triplet false-positives above 168 BPM when the 3/4 groove tempo (e.g. 138 vs 184)
        // carries strong autocorrelation energy (common in Boom-Bap / Desi Hip-Hop).
        if bpm > 168.0 {
            let lag_3_4 = ((best_lag as f64) * (4.0 / 3.0)).round() as usize;
            if lag_3_4 < norm_corrs.len() && norm_corrs[lag_3_4] >= norm_corrs[best_lag] * 0.72 {
                bpm = (fps * 60.0 / lag_3_4 as f64).clamp(min_bpm, max_bpm);
            }
        }

        let max_corr = norm_corrs[best_lag].max(max_raw_corr * 0.85);
        let avg_corr = total_corr / (max_lag - min_lag + 1) as f32;
        let confidence = if avg_corr > 1e-7 {
            (((max_corr / avg_corr - 1.0) / 3.0) as f64).clamp(0.15, 0.98)
        } else {
            0.20
        };

        ((bpm * 10.0).round() / 10.0, (confidence * 100.0).round() / 100.0)
    }

    /// Deterministic BPM detection using energy onset curve and harmonic-weighted autocorrelation.
    /// Skips leading silence and favors the active body window for tracks longer than 90s.
    pub fn detect_bpm(samples: &Arc<Vec<f32>>, sample_rate: u32) -> (f64, f64) {
        let total_frames = samples.len() / 2;
        if total_frames < sample_rate as usize * 5 {
            return (120.0, 0.3); // Fallback for very short snippets
        }
        let (lead_ms, _) = Self::detect_silence_bounds_ms(samples, sample_rate);
        let lead_frames = ((lead_ms as f64 * sample_rate as f64) / 1000.0) as usize;
        let body_start = if total_frames > sample_rate as usize * 90 {
            (sample_rate as usize * 25).max(lead_frames)
        } else {
            lead_frames
        }
        .min(total_frames.saturating_sub(sample_rate as usize * 8));
        let max_frames = (body_start + sample_rate as usize * 60).min(total_frames);
        Self::detect_bpm_for_frame_range(samples, body_start, max_frames, sample_rate)
    }

    /// Builds a local Tempo Map across the entire track to capture live percussion drift,
    /// Garba/Dandiya tempo acceleration, and multi-tempo Bollywood/club transitions.
    pub fn detect_tempo_map(
        samples: &Arc<Vec<f32>>,
        sample_rate: u32,
        duration_ms: u64,
    ) -> (f64, f64, Vec<TempoSegment>, f64, bool) {
        let total_frames = samples.len() / 2;
        if total_frames < sample_rate as usize * 8 || duration_ms < 8_000 {
            let (bpm, conf) = Self::detect_bpm(samples, sample_rate);
            return (
                bpm,
                conf,
                vec![TempoSegment {
                    start_ms: 0,
                    end_ms: duration_ms as i64,
                    bpm,
                    confidence: conf,
                }],
                0.0,
                false,
            );
        }

        let seg_sec = if duration_ms >= 60_000 { 16usize } else { 10usize };
        let seg_frames = sample_rate as usize * seg_sec;
        let mut segments = Vec::new();
        let mut cursor_frame = 0usize;

        while cursor_frame < total_frames {
            let mut end_frame = (cursor_frame + seg_frames).min(total_frames);
            // Fold tiny trailing remainder (< 6s) into current segment
            if total_frames.saturating_sub(end_frame) < sample_rate as usize * 6 {
                end_frame = total_frames;
            }
            let start_ms = ((cursor_frame as f64 / sample_rate as f64) * 1000.0).round() as i64;
            let end_ms = ((end_frame as f64 / sample_rate as f64) * 1000.0).round() as i64;
            let (bpm, conf) = Self::detect_bpm_for_frame_range(samples, cursor_frame, end_frame, sample_rate);
            segments.push(TempoSegment {
                start_ms,
                end_ms,
                bpm,
                confidence: conf,
            });
            cursor_frame = end_frame;
        }

        // Compute weighted average BPM & genuine tempo drift across confident windows
        let mut bpms: Vec<f64> = segments
            .iter()
            .filter(|s| s.confidence >= 0.45)
            .map(|s| s.bpm)
            .collect();
        if bpms.is_empty() {
            bpms = segments.iter().map(|s| s.bpm).collect();
        }
        bpms.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let median_bpm = bpms[bpms.len() / 2];

        // Normalize pure octave-flip outliers (2x, 0.5x) toward median tempo.
        // Only fold 3:4 / 4:3 triplet spikes on lower-confidence windows of longer tracks
        // so genuine 100->140 BPM Garba/Dandiya accelerations are NEVER erased!
        let allow_triplet_fold = segments.len() >= 6;
        for seg in &mut segments {
            let mults: &[f64] = if allow_triplet_fold && seg.confidence < 0.75 {
                &[2.0, 0.5, 0.75, 4.0 / 3.0]
            } else {
                &[2.0, 0.5]
            };
            for &mult in mults {
                if ((seg.bpm * mult - median_bpm).abs() / median_bpm.max(1.0)) <= 0.06 {
                    seg.bpm = ((seg.bpm * mult) * 10.0).round() / 10.0;
                    break;
                }
            }
        }

        // V4: Robust drift estimation ignores isolated single-window breakdown spikes on long tracks (>=6 segs),
        // while preserving genuine multi-segment or high-confidence tempo ramps (e.g. 100->140 BPM).
        let confident_bpms: Vec<f64> = segments
            .iter()
            .filter(|s| {
                s.confidence >= 0.45
                    && (s.confidence >= 0.75 || (s.bpm - median_bpm).abs() <= median_bpm * 0.25)
            })
            .map(|s| s.bpm)
            .collect();
        let (robust_min, robust_max) = if confident_bpms.len() >= 6 {
            let mut sorted = confident_bpms.clone();
            sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let lo_idx = (sorted.len() / 10).min(sorted.len() - 1);
            let hi_idx = sorted.len().saturating_sub(1 + sorted.len() / 10);
            (sorted[lo_idx], sorted[hi_idx])
        } else if !confident_bpms.is_empty() {
            let mn = confident_bpms.iter().copied().fold(f64::MAX, f64::min);
            let mx = confident_bpms.iter().copied().fold(0.0, f64::max);
            (mn, mx)
        } else {
            (median_bpm, median_bpm)
        };

        // Clamp isolated low-confidence outlier segments on longer tracks (>=6 segs)
        // so local_bpm_at_sec never returns a bogus spike inside a steady studio track.
        let mut consistent_runs = 0usize;
        let seg_len = segments.len();
        for i in 0..seg_len {
            if (segments[i].bpm - median_bpm).abs() > median_bpm * 0.12 {
                let prev_agrees = i > 0 && (segments[i - 1].bpm - segments[i].bpm).abs() <= 4.0;
                let next_agrees = i + 1 < seg_len && (segments[i + 1].bpm - segments[i].bpm).abs() <= 4.0;
                if prev_agrees || next_agrees || segments[i].confidence >= 0.75 || seg_len < 6 {
                    consistent_runs += 1;
                } else {
                    segments[i].bpm = median_bpm;
                }
            }
        }

        let mut w_sum = 0.0f64;
        let mut w_bpm = 0.0f64;
        let mut conf_sum = 0.0f64;

        for seg in &segments {
            let w = seg.confidence.max(0.1);
            w_sum += w;
            w_bpm += seg.bpm * w;
            conf_sum += seg.confidence;
        }

        let (global_bpm, global_bpm_conf) = Self::detect_bpm(samples, sample_rate);

        // Anchor avg_bpm tightly when global_bpm agrees within 4% or median_bpm is strongly supported
        let avg_bpm = if w_sum > 0.0 {
            let seg_avg = ((w_bpm / w_sum) * 10.0).round() / 10.0;
            if ((global_bpm - seg_avg).abs() / seg_avg.max(1.0)) <= 0.04 {
                ((global_bpm * 0.55 + seg_avg * 0.45) * 10.0).round() / 10.0
            } else {
                seg_avg
            }
        } else {
            median_bpm
        };

        // Compute separate, honest confidence metrics:
        let confident_confs: Vec<f64> = segments
            .iter()
            .filter(|s| s.confidence >= 0.45)
            .map(|s| s.confidence)
            .collect();
        let confident_conf_avg = if !confident_confs.is_empty() {
            confident_confs.iter().sum::<f64>() / confident_confs.len() as f64
        } else {
            conf_sum / segments.len().max(1) as f64
        };
        let bpm_confidence = ((global_bpm_conf * 0.70 + confident_conf_avg * 0.30) * 100.0).round() / 100.0;

        let drift_bpm = ((robust_max - robust_min).max(0.0) * 10.0).round() / 10.0;
        let is_variable_tempo = drift_bpm >= 4.0 && (consistent_runs > 0 || confident_bpms.len() < 4);

        // On steady-tempo studio masters, clamp residual outlier segments (e.g. ambient intro 120.0
        // fallbacks or outro hi-hat octaves) so local_bpm_at_sec matches the track's verified tempo.
        if !is_variable_tempo {
            for seg in &mut segments {
                if ((seg.bpm - avg_bpm).abs() / avg_bpm.max(1.0)) > 0.06 {
                    seg.bpm = avg_bpm;
                }
            }
        }

        (avg_bpm, bpm_confidence, segments, drift_bpm, is_variable_tempo)
    }

    /// Detects rhythmic meter grouping (4/4, 3/4, 6/8, or honest `"uncertain"` fallback)
    /// by measuring onset-accent periodicity across downbeat-aligned beat positions.
    pub fn detect_meter(
        samples: &Arc<Vec<f32>>,
        sample_rate: u32,
        bpm: f64,
        downbeat_offset_ms: i64,
    ) -> MeterAnalysis {
        let total_frames = samples.len() / 2;
        let clean_bpm = bpm.clamp(60.0, 200.0);
        let beat_ms = 60_000.0 / clean_bpm;
        let beat_frames = ((sample_rate as f64 * beat_ms) / 1000.0).round() as usize;
        let raw_offset_frames = ((sample_rate as f64 * downbeat_offset_ms.max(0) as f64) / 1000.0).round() as usize;
        // Skip silent/ambient intros so meter is measured on the track's active drum groove
        let (lead_ms, _) = Self::detect_silence_bounds_ms(samples, sample_rate);
        let skip_intro_frames = if total_frames > beat_frames * 120 {
            ((lead_ms as f64 / 1000.0 + 16.0) * sample_rate as f64).round() as usize
        } else {
            ((lead_ms as f64 / 1000.0) * sample_rate as f64).round() as usize
        };
        let bars_to_skip = skip_intro_frames.saturating_sub(raw_offset_frames) / (beat_frames * 4).max(1);
        let offset_frames = (raw_offset_frames + bars_to_skip * beat_frames * 4)
            .min(total_frames.saturating_sub(beat_frames * 16));

        if beat_frames < 100 || total_frames <= offset_frames + beat_frames * 12 {
            return MeterAnalysis {
                beats_per_bar: 4,
                meter_label: "uncertain".to_string(),
                confidence: 0.35,
            };
        }

        // Measure transient/accent energy in a 60ms window at each beat (up to 96 beats)
        let probe_frames = ((sample_rate as usize * 60) / 1000).min(beat_frames / 2).max(1);
        let max_beats = ((total_frames - offset_frames) / beat_frames).min(96);
        let mut beat_accents = Vec::with_capacity(max_beats);

        for b in 0..max_beats {
            let start = offset_frames + b * beat_frames;
            let end = (start + probe_frames).min(total_frames);
            let mut sum_sq = 0.0f64;
            let mut n = 0usize;
            for f in start..end {
                let m = 0.5 * (samples[f * 2] as f64 + samples[f * 2 + 1] as f64);
                sum_sq += m * m;
                n += 1;
            }
            beat_accents.push(if n > 0 { (sum_sq / n as f64).sqrt() } else { 0.0 });
        }

        // Compute normalized autocorrelation of beat accent strengths at lags 3, 4, and 6
        let mean = beat_accents.iter().sum::<f64>() / beat_accents.len().max(1) as f64;
        let centered: Vec<f64> = beat_accents.iter().map(|v| v - mean).collect();
        let energy: f64 = centered.iter().map(|v| v * v).sum();
        if energy < 1e-6 {
            return MeterAnalysis {
                beats_per_bar: 4,
                meter_label: "uncertain".to_string(),
                confidence: 0.35,
            };
        }

        let autocorr = |lag: usize| -> f64 {
            if centered.len() <= lag {
                return 0.0;
            }
            let mut sum = 0.0;
            for i in 0..(centered.len() - lag) {
                sum += centered[i] * centered[i + lag];
            }
            sum / energy
        };

        let c3 = autocorr(3);
        let c4 = autocorr(4);
        let c6 = autocorr(6);
        let c8 = autocorr(8);

        // Distinguish genuine 6/8 vs genuine 3/4 vs standard 4/4 (protecting syncopated 4/4 dance/hip-hop tracks):
        // In 4/4 syncopated rhythms (Dhol/Bhangra, Hip-Hop, Reggaeton, Funk), lag 3 or half-bar phrasing can
        // carry accent energy, while 2-bar (lag 8) periodicity stays stronger than 3-beat waltz repetition.
        let (beats_per_bar, label, best_score, runner_up) = if c6 > c4 * 1.30 && c6 > c3 * 1.15 && c6 > c8 * 1.25 && c6 >= 0.24 {
            (6u8, "6/8", c6, c3.max(c4))
        } else if c3 > c4 * 1.45 && c4 < 0.18 && c3 > c8 * 1.20 && c3 >= 0.28 {
            (3u8, "3/4", c3, c4.max(c6))
        } else {
            (4u8, "4/4", c4.max(c8).max(0.15), c3.max(c6))
        };

        let margin = (best_score - runner_up).max(0.0);
        let confidence = (0.40 + best_score.max(0.0) * 0.40 + margin * 0.70).clamp(0.25, 0.96);

        if best_score < 0.14 || confidence < 0.50 {
            MeterAnalysis {
                beats_per_bar: 4,
                meter_label: "uncertain".to_string(),
                confidence: (confidence * 100.0).round() / 100.0,
            }
        } else {
            MeterAnalysis {
                beats_per_bar,
                meter_label: label.to_string(),
                confidence: (confidence * 100.0).round() / 100.0,
            }
        }
    }

    /// Detects leading and trailing silence durations in milliseconds using a sustained
    /// -46 dBFS (~0.005 RMS) threshold across 50 ms stereo windows.
    pub fn detect_silence_bounds_ms(samples: &[f32], sample_rate: u32) -> (i64, i64) {
        let total_frames = samples.len() / 2;
        if total_frames == 0 || sample_rate == 0 {
            return (0, 0);
        }
        let hop_frames = ((sample_rate as usize) * 50 / 1000).max(1);
        let num_hops = total_frames / hop_frames;
        if num_hops == 0 {
            return (0, 0);
        }
        let lead_threshold_rms = 0.005_f32; // ~ -46 dBFS for leading intro silence
        let tail_threshold_rms = 0.022_f32; // ~ -33 dBFS trims dead fade/reverb tails too
        let hop_rms = |h: usize| -> f32 {
            let start = h * hop_frames * 2;
            let mut sum_sq = 0.0_f32;
            for i in 0..hop_frames {
                let l = samples[start + i * 2];
                let r = samples[start + i * 2 + 1];
                sum_sq += 0.5 * (l * l + r * r);
            }
            (sum_sq / hop_frames as f32).sqrt()
        };

        let first_active = (0..num_hops).find(|&h| hop_rms(h) >= lead_threshold_rms);
        let last_active = (0..num_hops).rev().find(|&h| hop_rms(h) >= tail_threshold_rms)
            .or_else(|| (0..num_hops).rev().find(|&h| hop_rms(h) >= lead_threshold_rms));
        match (first_active, last_active) {
            (Some(first), Some(last)) => {
                let lead_ms = (first * 50) as i64;
                let tail_hops = num_hops.saturating_sub(last + 1);
                let tail_ms = (tail_hops * 50) as i64;
                (lead_ms, tail_ms)
            }
            _ => (0, 0),
        }
    }

    /// Snaps a candidate cue/exit time to the lowest-RMS 30 ms trough within `±window_sec`
    /// so transitions avoid chopping directly inside sung syllables or transient peaks.
    pub fn snap_to_energy_trough_sec(
        samples: &[f32],
        sample_rate: u32,
        target_sec: f64,
        window_sec: f64,
    ) -> f64 {
        let total_frames = samples.len() / 2;
        if total_frames == 0 || sample_rate == 0 {
            return target_sec.max(0.0);
        }
        let hop = ((sample_rate as usize) * 30 / 1000).max(1);
        let lo_f = (((target_sec - window_sec).max(0.0)) * sample_rate as f64) as usize;
        let hi_f = (((target_sec + window_sec).max(0.0)) * sample_rate as f64)
            .min(total_frames.saturating_sub(hop) as f64) as usize;
        if hi_f <= lo_f {
            return target_sec.max(0.0);
        }
        let mut best_f = lo_f;
        let mut best_e = f32::MAX;
        let mut f = lo_f;
        while f <= hi_f {
            let mut sum_sq = 0.0_f32;
            for i in 0..hop {
                let l = samples[(f + i) * 2];
                let r = samples[(f + i) * 2 + 1];
                sum_sq += 0.5 * (l * l + r * r);
            }
            let e = sum_sq / hop as f32;
            if e < best_e {
                best_e = e;
                best_f = f;
            }
            f += hop / 2;
        }
        best_f as f64 / sample_rate as f64
    }

    /// Detects downbeat offset in milliseconds and bar-accent confidence via multi-bar
    /// beat-phase folding across active groove bars (preventing single-spike 0.92 saturation).
    pub fn detect_downbeat(samples: &Arc<Vec<f32>>, sample_rate: u32, bpm: f64) -> (i64, f64) {
        let total_frames = samples.len() / 2;
        let clean_bpm = bpm.clamp(60.0, 200.0);
        let beat_period_ms = 60000.0 / clean_bpm;
        let beat_period_frames = ((sample_rate as f64 * beat_period_ms) / 1000.0) as usize;

        if total_frames < beat_period_frames * 2 || beat_period_frames == 0 {
            return (0, 0.30);
        }

        let (lead_silence_ms, _) = Self::detect_silence_bounds_ms(samples, sample_rate);
        // Probe active groove body (skip ambient first 8s when full track >= 45s) while folding phase cleanly
        let body_skip_ms = if (total_frames as f64 / sample_rate.max(1) as f64) >= 45.0 {
            lead_silence_ms + 8_000
        } else {
            lead_silence_ms
        };
        let mut start_frame = ((body_skip_ms as f64 * sample_rate as f64) / 1000.0).round() as usize;
        if start_frame + beat_period_frames * 4 >= total_frames {
            start_frame = (((lead_silence_ms as f64 * sample_rate as f64) / 1000.0).round() as usize)
                .min(total_frames.saturating_sub(beat_period_frames * 2));
        }

        let step_ms = 10usize;
        let step_frames = ((sample_rate as usize * step_ms) / 1000).max(1);
        let steps_per_beat = ((beat_period_ms / step_ms as f64).round() as usize).max(4);
        let remaining_frames = total_frames.saturating_sub(start_frame);
        let max_bars = 16usize;
        let num_steps = (remaining_frames / step_frames).min(steps_per_beat * 4 * max_bars);
        if num_steps < steps_per_beat * 2 {
            return (0, 0.32);
        }

        let mut env = Vec::with_capacity(num_steps);
        for s in 0..num_steps {
            let base = (start_frame + s * step_frames) * 2;
            let mut sum_sq = 0.0f32;
            let chunk = step_frames.min((remaining_frames - s * step_frames).max(1));
            for i in 0..chunk {
                let idx = base + i * 2;
                if idx + 1 >= samples.len() {
                    break;
                }
                let l = samples[idx];
                let r = samples[idx + 1];
                sum_sq += 0.5 * (l * l + r * r);
            }
            env.push((sum_sq / chunk as f32).sqrt());
        }

        let mut onsets = vec![0.0f64; num_steps];
        for s in 1..num_steps {
            onsets[s] = (env[s] - env[s - 1]).max(0.0) as f64;
        }

        // 1. Find strongest repeating beat phase inside one beat period
        let mut phase_sums = vec![0.0f64; steps_per_beat];
        let mut phase_cnts = vec![0usize; steps_per_beat];
        for (idx, &v) in onsets.iter().enumerate() {
            let p = idx % steps_per_beat;
            phase_sums[p] += v;
            phase_cnts[p] += 1;
        }
        let phase_means: Vec<f64> = phase_sums
            .iter()
            .zip(phase_cnts.iter())
            .map(|(&s, &c)| if c > 0 { s / c as f64 } else { 0.0 })
            .collect();
        let mean_phase_e = (phase_means.iter().sum::<f64>() / steps_per_beat as f64).max(1e-7);

        let mut best_beat_phase = 0usize;
        let mut best_phase_val = -1.0f64;
        for (p, &v) in phase_means.iter().enumerate() {
            if v > best_phase_val {
                best_phase_val = v;
                best_beat_phase = p;
            }
        }
        let pulse_clarity = ((best_phase_val / mean_phase_e) - 1.0).clamp(0.0, 2.5);

        // 2. Measure bar-level (4-beat) downbeat accent prominence over folded beats
        let total_beats = num_steps / steps_per_beat;
        let mut bar_pos_sums = [0.0f64; 4];
        let mut bar_pos_cnts = [0usize; 4];
        for b in 0..total_beats {
            let center = b * steps_per_beat + best_beat_phase;
            let lo = center.saturating_sub(1);
            let hi = (center + 1).min(num_steps - 1);
            let beat_peak = (lo..=hi).map(|k| onsets[k]).fold(0.0f64, f64::max);
            bar_pos_sums[b % 4] += beat_peak;
            bar_pos_cnts[b % 4] += 1;
        }
        let mut bar_means = [0.0f64; 4];
        for i in 0..4 {
            bar_means[i] = if bar_pos_cnts[i] > 0 {
                bar_pos_sums[i] / bar_pos_cnts[i] as f64
            } else {
                0.0
            };
        }
        let bar_avg = (bar_means.iter().sum::<f64>() / 4.0).max(1e-7);
        let mut best_bar_idx = 0usize;
        let mut best_bar_val = -1.0f64;
        for i in 0..4 {
            if bar_means[i] > best_bar_val {
                best_bar_val = bar_means[i];
                best_bar_idx = i;
            }
        }
        let sorted_bars = {
            let mut b = bar_means;
            b.sort_by(|a, c| a.partial_cmp(c).unwrap_or(std::cmp::Ordering::Equal));
            b
        };
        let runner_up_bar = sorted_bars[2].max(1e-7);
        let bar_accent_ratio = (best_bar_val / bar_avg - 1.0).clamp(0.0, 1.5);
        let bar_margin = ((best_bar_val - runner_up_bar) / runner_up_bar).clamp(0.0, 1.0);

        let raw_conf = if total_beats >= 8 {
            0.22 + (pulse_clarity / 2.2) * 0.28 + (bar_accent_ratio / 0.85) * 0.30 + bar_margin * 0.22
        } else {
            0.22 + (pulse_clarity / 2.2) * 0.48
        };
        let conf = raw_conf.clamp(0.25, 0.92);

        let probe_start_ms = (start_frame as f64 / sample_rate.max(1) as f64) * 1000.0;
        let detected_offset_ms =
            probe_start_ms + (best_bar_idx * steps_per_beat + best_beat_phase) as f64 * step_ms as f64;
        let phase_aligned = (detected_offset_ms % beat_period_ms).round() as i64;
        (phase_aligned.max(0), ((conf * 100.0).round()) / 100.0)
    }

    /// Detects phase-aligned downbeat offset in milliseconds from audio onset energies
    pub fn detect_downbeat_offset(samples: &Arc<Vec<f32>>, sample_rate: u32, bpm: f64) -> i64 {
        Self::detect_downbeat(samples, sample_rate, bpm).0
    }

    /// Evaluates percussion characteristics (kick, snare, hi-hat presence, syncopation index)
    /// and classifies rhythmic groove patterns (including authentic Garba 3-Taali vs 4/4 EDM kicks,
    /// Dandiya stick transients, and Punjabi live dhol dagga/tilli signatures).
    pub fn detect_rhythm_and_percussion(
        samples: &Arc<Vec<f32>>,
        sample_rate: u32,
        bpm: f64,
        downbeat_offset_ms: i64,
        meter: &MeterAnalysis,
        _duration_ms: u64,
    ) -> RhythmAnalysisResult {
        let clean_bpm = bpm.clamp(60.0, 200.0);
        let alt_bpms = vec![
            ((clean_bpm * 0.5) * 10.0).round() / 10.0,
            ((clean_bpm * 2.0) * 10.0).round() / 10.0,
            ((clean_bpm * 0.75) * 10.0).round() / 10.0,
        ];

        let total_frames = samples.len() / 2;
        let sr = sample_rate.max(8000) as f64;
        let beat_ms = 60_000.0 / clean_bpm;
        let beat_frames = ((sr * beat_ms) / 1000.0).round() as usize;
        let offset_frames = ((sr * downbeat_offset_ms.max(0) as f64) / 1000.0).round() as usize;

        if beat_frames < 100 || total_frames <= offset_frames + beat_frames * 8 {
            return RhythmAnalysisResult {
                kick_presence: 0.60,
                snare_clap_presence: 0.55,
                hihat_presence: 0.50,
                syncopation_index: 0.20,
                rhythmic_pattern_detected: "unclassified".to_string(),
                rhythm_confidence: 0.40,
                alternative_bpms: alt_bpms,
            };
        }

        let dt = 1.0 / sr;
        let lp_90 = (dt / (1.0 / (2.0 * std::f64::consts::PI * 90.0) + dt)).clamp(0.0005, 0.4);
        let lp_150 = (dt / (1.0 / (2.0 * std::f64::consts::PI * 150.0) + dt)).clamp(0.001, 0.45);
        let lp_1500 = (dt / (1.0 / (2.0 * std::f64::consts::PI * 1500.0) + dt)).clamp(0.01, 0.75);
        let lp_4000 = (dt / (1.0 / (2.0 * std::f64::consts::PI * 4000.0) + dt)).clamp(0.02, 0.9);
        let lp_5000 = (dt / (1.0 / (2.0 * std::f64::consts::PI * 5000.0) + dt)).clamp(0.02, 0.95);

        let max_beats = ((total_frames - offset_frames) / beat_frames).min(64);
        let probe_len = ((sr * 0.05).round() as usize).min(beat_frames / 3).max(1);

        let mut on_beat_low = 0.0f64;
        let mut on_beat_mid = 0.0f64;
        let mut on_beat_high = 0.0f64;
        let mut off_beat_mid = 0.0f64;
        let mut off_beat_high = 0.0f64;
        let mut dagga_low = 0.0f64;
        let mut tilli_high = 0.0f64;
        let mut beat_count = 0usize;

        for b in 0..max_beats {
            let beat_start = offset_frames + b * beat_frames;
            let half_beat = beat_start + beat_frames / 2;

            if beat_start + probe_len >= total_frames || half_beat + probe_len >= total_frames {
                break;
            }

            let mut s90 = 0.0f64;
            let mut s150 = 0.0f64;
            let mut s1500 = 0.0f64;
            let mut s4000 = 0.0f64;
            let mut s5000 = 0.0f64;

            let mut low_acc = 0.0f64;
            let mut mid_acc = 0.0f64;
            let mut high_acc = 0.0f64;
            let mut dagga_acc = 0.0f64;
            let mut tilli_acc = 0.0f64;

            for f in beat_start..(beat_start + probe_len) {
                let m = 0.5 * (samples[f * 2] as f64 + samples[f * 2 + 1] as f64);
                s90 += lp_90 * (m - s90);
                s150 += lp_150 * (m - s150);
                s1500 += lp_1500 * (m - s1500);
                s4000 += lp_4000 * (m - s4000);
                s5000 += lp_5000 * (m - s5000);

                let tilli_band = s4000 - s1500;
                let hi_band = m - s5000;

                low_acc += s150 * s150;
                mid_acc += tilli_band * tilli_band;
                high_acc += hi_band * hi_band;
                dagga_acc += s90 * s90;
                tilli_acc += tilli_band * tilli_band;
            }

            on_beat_low += (low_acc / probe_len as f64).sqrt();
            on_beat_mid += (mid_acc / probe_len as f64).sqrt();
            on_beat_high += (high_acc / probe_len as f64).sqrt();
            dagga_low += (dagga_acc / probe_len as f64).sqrt();
            tilli_high += (tilli_acc / probe_len as f64).sqrt();

            let mut off_s1500 = 0.0f64;
            let mut off_s4000 = 0.0f64;
            let mut off_s5000 = 0.0f64;
            let mut off_mid_acc = 0.0f64;
            let mut off_high_acc = 0.0f64;

            for f in half_beat..(half_beat + probe_len) {
                let m = 0.5 * (samples[f * 2] as f64 + samples[f * 2 + 1] as f64);
                off_s1500 += lp_1500 * (m - off_s1500);
                off_s4000 += lp_4000 * (m - off_s4000);
                off_s5000 += lp_5000 * (m - off_s5000);

                let tilli_band = off_s4000 - off_s1500;
                let hi_band = m - off_s5000;

                off_mid_acc += tilli_band * tilli_band;
                off_high_acc += hi_band * hi_band;
            }

            off_beat_mid += (off_mid_acc / probe_len as f64).sqrt();
            off_beat_high += (off_high_acc / probe_len as f64).sqrt();
            beat_count += 1;
        }

        let bc = beat_count.max(1) as f64;
        let avg_on_low = on_beat_low / bc;
        let avg_on_mid = on_beat_mid / bc;
        let avg_on_high = on_beat_high / bc;
        let avg_off_mid = off_beat_mid / bc;
        let avg_off_high = off_beat_high / bc;
        let avg_dagga = dagga_low / bc;
        let avg_tilli = tilli_high / bc;

        let kick_presence = (avg_on_low * 4.5).clamp(0.10, 0.98);
        let snare_clap_presence = (avg_on_mid * 4.2).clamp(0.10, 0.98);
        let hihat_presence = ((avg_on_high + avg_off_high) * 3.8).clamp(0.10, 0.98);

        let total_energy = avg_on_low + avg_on_mid + avg_off_mid + 1e-6;
        let syncopation_index = ((avg_off_mid * 1.8) / total_energy).clamp(0.05, 0.85);

        let is_triple_meter = meter.beats_per_bar == 3 || meter.beats_per_bar == 6 || meter.meter_label == "3/4" || meter.meter_label == "6/8";

        let (pattern, conf) = if is_triple_meter && meter.confidence >= 0.50 {
            ("authentic_3_taali", (0.75 + meter.confidence * 0.20).clamp(0.65, 0.95))
        } else if clean_bpm >= 122.0 && clean_bpm <= 146.0 && avg_on_high >= 0.08 && avg_off_high >= 0.06 {
            ("sharp_dandiya_sticks", 0.85)
        } else if avg_dagga >= 0.045 && avg_tilli >= 0.040 && syncopation_index >= 0.32 {
            ("live_punjabi_dhol", 0.88)
        } else if kick_presence >= 0.70 && syncopation_index <= 0.25 && meter.meter_label == "4/4" {
            ("four_on_floor", 0.86)
        } else if syncopation_index >= 0.42 {
            ("syncopated_dembow", 0.80)
        } else if kick_presence >= 0.40 && snare_clap_presence >= 0.35 {
            ("standard_pop_groove", 0.78)
        } else {
            ("unclassified", 0.50)
        };

        RhythmAnalysisResult {
            kick_presence: (kick_presence * 100.0).round() / 100.0,
            snare_clap_presence: (snare_clap_presence * 100.0).round() / 100.0,
            hihat_presence: (hihat_presence * 100.0).round() / 100.0,
            syncopation_index: (syncopation_index * 100.0).round() / 100.0,
            rhythmic_pattern_detected: pattern.to_string(),
            rhythm_confidence: (conf * 100.0).round() / 100.0,
            alternative_bpms: alt_bpms,
        }
    }
}

#[cfg(test)]
mod stage_f_bpm_meter_tests {
    use super::*;

    #[test]
    fn downbeat_confidence_does_not_saturate_on_flat_bars() {
        let sr = 44_100u32;
        let dur_sec = 20usize;
        let mut samples = vec![0.002f32; sr as usize * dur_sec * 2];
        // Identical amplitude kicks every 0.5s (120 BPM) with zero bar-1 emphasis
        let beat_frames = sr as usize / 2;
        let total_beats = (dur_sec * 2).saturating_sub(1);
        for b in 0..total_beats {
            let start = b * beat_frames;
            for i in 0..400usize {
                let idx = (start + i) * 2;
                if idx + 1 < samples.len() {
                    let v = 0.65f32 * (-(i as f32) / 90.0).exp();
                    samples[idx] += v;
                    samples[idx + 1] += v;
                }
            }
        }
        let (_offset, conf) = BpmDetector::detect_downbeat(&Arc::new(samples), sr, 120.0);
        assert!(conf < 0.70, "uniform beat bars must not falsely saturate downbeat confidence to 0.92, got {}", conf);
    }

    #[test]
    fn detect_meter_protects_syncopated_4_4_using_two_bar_periodicity() {
        let sr = 44_100u32;
        let dur_sec = 40usize;
        let mut samples = vec![0.002f32; sr as usize * dur_sec * 2];
        let beat_frames = sr as usize / 2; // 120 BPM
        let total_beats = (dur_sec * 2).saturating_sub(1);
        for b in 0..total_beats {
            let amp = match b % 8 {
                0 => 0.90f32, // Strong bar 1 downbeat
                2 | 6 => 0.45f32,
                3 => 0.55f32, // Mild syncopation near beat 3/4
                4 => 0.80f32, // Bar 2 downbeat
                _ => 0.25f32,
            };
            let start = b * beat_frames;
            for i in 0..600usize {
                let idx = (start + i) * 2;
                if idx + 1 < samples.len() {
                    let v = amp * (-(i as f32) / 140.0).exp();
                    samples[idx] += v;
                    samples[idx + 1] += v;
                }
            }
        }
        let meter = BpmDetector::detect_meter(&Arc::new(samples), sr, 120.0, 0);
        assert_eq!(meter.beats_per_bar, 4, "8-beat repeating syncopated groove must stay 4/4, got {}", meter.meter_label);
    }
}
