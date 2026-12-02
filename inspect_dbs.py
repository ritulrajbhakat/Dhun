import sqlite3

for db_path in [
    r'c:\Users\ritul\.gemini\antigravity-ide\scratch\dhun\dhun_local_helper.db',
    r'c:\Users\ritul\.gemini\antigravity-ide\scratch\dhun\dhun_helper_data\dhun_local_helper.db'
]:
    print(f"\n=== Database: {db_path} ===")
    try:
        conn = sqlite3.connect(db_path)
        cur = conn.cursor()
        tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
        print("Tables:", tables)
        if "local_party_rooms" in tables:
            rooms = cur.execute("SELECT room_id, party_name, party_size, attendee_count, target_cache_capacity, status FROM local_party_rooms").fetchall()
            print("Rooms count:", len(rooms))
            for r in rooms:
                print("  Room:", r)
        if "local_room_submissions" in tables:
            sub_count = cur.execute("SELECT count(*) FROM local_room_submissions").fetchone()[0]
            print("Submissions count:", sub_count)
            sample_subs = cur.execute("SELECT id, title, artist, acquisition_status, lifecycle_stage, cache_id FROM local_room_submissions LIMIT 5").fetchall()
            for s in sample_subs:
                print("  Sub:", s)
        if "tracks" in tables:
            print("Tracks count:", cur.execute("SELECT count(*) FROM tracks").fetchone()[0])
        if "global_song_catalogue" in tables:
            print("Global song catalogue count:", cur.execute("SELECT count(*) FROM global_song_catalogue").fetchone()[0])
        if "audio_assets" in tables:
            print("Audio assets count:", cur.execute("SELECT count(*) FROM audio_assets").fetchone()[0])

        conn.close()
    except Exception as e:
        print("Error:", e)
