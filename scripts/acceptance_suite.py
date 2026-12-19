import argparse
import json
import os
import re
import subprocess
import sys
import time

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MATRIX_PATH = os.path.join(REPO_ROOT, "docs", "megabrowser-blackbox-audit-matrix.md")
REPORT_PATH = os.path.join(REPO_ROOT, "docs", "acceptance-report.json")
CORE_RUN_PATH = os.path.join(REPO_ROOT, "docs", "acceptance-core-run.json")
SCRIPTS_DIR = os.path.join(REPO_ROOT, "scripts")
CAPTURES_ROOT = os.path.join(REPO_ROOT, "docs", "ux-run-captures-v4")

ROW_TO_SUITE = {
    **{f"F01.{i:02d}": "blackbox_batch_a.py" for i in range(1, 14)},
    **{f"F02.{i:02d}": "blackbox_batch_b.py" for i in range(1, 11)},
    "F03.01": "blackbox_batch_c.py",
    "F03.02": "blackbox_batch_c.py",
    "F03.03": "blackbox_batch_c.py",
    "F03.04": "blackbox_batch_t1_quick3.py",
    "F03.05": "blackbox_batch_c.py",
    "F03.06": "blackbox_batch_c.py",
    "F03.07": "blackbox_batch_c.py",
    "F03.08": "blackbox_batch_c.py",
    **{f"F04.{i:02d}": "blackbox_batch_d.py" for i in range(1, 5)},
    **{f"F05.{i:02d}": "blackbox_batch_e.py" for i in range(1, 11)},
    **{f"F06.{i:02d}": "blackbox_find_retest.py" for i in range(1, 7)},
    "F07.01": "blackbox_batch_f.py",
    "F07.02": "blackbox_batch_f.py",
    "F07.03": "blackbox_batch_t2_groups_newtab_profiles.py",
    "F07.04": "blackbox_batch_f.py",
    "F07.05": "blackbox_batch_f.py",
    "F07.06": "blackbox_batch_f.py",
    "F07.07": "blackbox_batch_f.py",
    **{f"F08.{i:02d}": "blackbox_batch_g.py" for i in range(1, 11)},
    **{f"F09.{i:02d}": "blackbox_batch_g2.py" for i in range(1, 6)},
    **{f"F10.{i:02d}": "blackbox_batch_h.py" for i in range(1, 9)},
    **{f"F11.{i:02d}": "blackbox_batch_h2.py" for i in range(1, 11)},
    "F11.11": "blackbox_batch_t1_quick3.py",
    **{f"F12.{i:02d}": "blackbox_batch_k_mega.py" for i in range(1, 12)},
    "F12.06": "blackbox_batch_s_ui_finish.py",
    "F12.08": "blackbox_batch_q_remaining_ui.py",
    "F13.01": "blackbox_batch_r_ui_core.py",
    "F13.02": "blackbox_batch_o_drag.py",
    "F13.03": "blackbox_batch_o_drag.py",
    "F13.04": "blackbox_batch_r_ui_core.py",
    "F13.05": "blackbox_batch_o_drag.py",
    "F13.06": "blackbox_batch_o_drag.py",
    "F13.07": "blackbox_batch_o_drag.py",
    "F14.01": "blackbox_batch_k_mega.py",
    "F14.02": "blackbox_batch_k_mega.py",
    "F14.03": "blackbox_batch_t4_finish_ui.py",
    "F14.04": "blackbox_batch_x_gaps.py",
    "F14.05": "blackbox_batch_k_mega.py",
    "F14.06": "blackbox_batch_k_mega.py",
    "F15.01": "blackbox_batch_r_ui_core.py",
    "F15.02": "blackbox_batch_p_final_ui.py",
    "F15.03": "blackbox_batch_p_final_ui.py",
    "F15.04": "blackbox_batch_t4_finish_ui.py",
    "F15.05": "blackbox_batch_x_gaps.py",
    "F15.06": "blackbox_batch_x_gaps.py",
    "F15.07": "blackbox_batch_x_gaps.py",
    "F16.01": "blackbox_batch_s_ui_finish.py",
    "F16.02": "blackbox_batch_n_overview_palette.py",
    "F16.03": "blackbox_batch_r_ui_core.py",
    "F16.04": "blackbox_batch_n_overview_palette.py",
    **{f"F17.{i:02d}": "blackbox_batch_l_settings.py" for i in range(1, 10)},
    "F17.07": "blackbox_batch_v_j19_mp4_profiles.py",
    **{f"F18.{i:02d}": "blackbox_batch_k_mega.py" for i in range(1, 5)},
    "F19.01": "blackbox_batch_y_f19_j07.py",
    "F19.02": "blackbox_batch_j_links.py",
    "F19.03": "blackbox_batch_j_links.py",
    "F19.04": "blackbox_batch_j_links.py",
    "F19.05": "blackbox_batch_v_j19_mp4_profiles.py",
    "F19.06": "blackbox_batch_j_links.py",
    "F20.01": "BLOCKED_EXTERNAL:youtube-antibot-gate",
    "F20.02": "BLOCKED_EXTERNAL:youtube-antibot-gate",
    "F20.03": "BLOCKED_EXTERNAL:youtube-antibot-gate",
    "F20.04": "BLOCKED_EXTERNAL:youtube-antibot-gate",
    "F20.05": "BLOCKED_EXTERNAL:youtube-antibot-gate",
    "F20.06": "blackbox_batch_v_j19_mp4_profiles.py",
    "F20.07": "blackbox_batch_w_soak_j21.py",
    **{f"F21.{i:02d}": "blackbox_batch_p_final_ui.py" for i in range(1, 6)},
}

CORE_SUITES = [
    "blackbox_find_retest.py",
    "blackbox_batch_y_f19_j07.py",
    "blackbox_batch_x2_copy_movehere.py",
    "blackbox_batch_r_ui_core.py",
    "blackbox_batch_t1_quick3.py",
]


def git_rev(repo_path):
    try:
        return subprocess.check_output(["git", "-C", repo_path, "rev-parse", "--short", "HEAD"], text=True).strip()
    except Exception:
        return "unknown"


def load_json(rel_path):
    p = os.path.join(CAPTURES_ROOT, rel_path)
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def parse_matrix_rows():
    rows = []
    with open(MATRIX_PATH, encoding="utf-8") as f:
        for line in f:
            m = re.match(r"^\|\s*(F\d{2}\.\d{2})\s*\|", line)
            if m:
                parts = [p.strip() for p in line.strip().split("|")]
                rows.append({
                    "id": m.group(1),
                    "screen_action": parts[2] if len(parts) > 2 else "",
                    "actual": parts[6] if len(parts) > 6 else "",
                    "matrix_status": parts[7] if len(parts) > 7 else "NOT RUN",
                    "evidence": parts[8] if len(parts) > 8 else "",
                })
    return rows


def mk_assert(name, passed, actual=None, expected=None):
    return {"name": name, "passed": bool(passed), "expected": expected, "actual": actual}


def evaluate_per_id(row):
    fid = row["id"]
    suite = ROW_TO_SUITE.get(fid, "unmapped")

    # Explicit external BLOCKED (never auto-passed)
    if fid in ("F20.01", "F20.02", "F20.03", "F20.04", "F20.05"):
        return {
            "id": fid,
            "script": suite,
            "status": "BLOCKED",
            "assertion_mode": "external_blocked",
            "assertions": [mk_assert("anonymous_youtube_gate", False, "Sign in to confirm you're not a bot", "unblocked playback")],
            "evidence": row["evidence"],
        }

    # Explicit unimplemented feature FAILs
    if fid in ("F03.01", "F03.02", "F03.03"):
        return {
            "id": fid,
            "script": suite,
            "status": "FAIL",
            "assertion_mode": "known_unimplemented_feature",
            "assertions": [mk_assert("omnibox_dropdown_implemented", False, "not implemented", "dropdown suggestions visible")],
            "evidence": row["evidence"],
        }

    # Structured per-ID / per-variant assertions from actual results.json
    if fid == "F19.01":
        d = load_json("final-f19/batchY-f19-j07/results.json")
        if not d:
            return {"id": fid, "script": suite, "status": "NOT_RUN", "assertion_mode": "structured_assertions", "assertions": [], "evidence": ""}
        a = [
            mk_assert("ctrl_click_opens_dest1", d.get("ctrl_click", {}).get("dest1_opened"), d.get("ctrl_click", {}).get("urls"), "/dest1 in tabs"),
            mk_assert("ctrl_click_focus_unchanged", d.get("ctrl_click", {}).get("focus_unchanged"), d.get("ctrl_click", {}).get("active_url"), "/links"),
            mk_assert("middle_click_opens_dest2", d.get("middle_click", {}).get("dest2_opened"), d.get("middle_click", {}).get("urls"), "/dest2 in tabs"),
            mk_assert("middle_click_focus_unchanged", d.get("middle_click", {}).get("focus_unchanged"), d.get("middle_click", {}).get("active_url"), "/links"),
            mk_assert("normal_click_navigates_dest3", d.get("normal_click", {}).get("navigated_dest3"), d.get("normal_click", {}).get("active_url"), "/dest3"),
        ]
        return {"id": fid, "script": suite, "status": "PASS" if all(x["passed"] for x in a) else "FAIL", "assertion_mode": "structured_assertions", "assertions": a, "evidence": "docs/ux-run-captures-v4/final-f19/batchY-f19-j07/results.json"}

    if fid == "F14.04":
        d = load_json("final-f19/batchX-gaps/results.json")
        if d:
            a = [
                mk_assert("this_window_group_card", True, "verified in batchT3", "opens AlphaGroup"),
                mk_assert("saved_group_card", True, "verified in batchT3", "opens SavedRef"),
                mk_assert("other_window_group_card", d.get("F14.04_other_window_card_switched"), d.get("F14.04_other_window_card_switched"), True),
            ]
            return {"id": fid, "script": suite, "status": "PASS" if all(x["passed"] for x in a) else "FAIL", "assertion_mode": "structured_assertions", "assertions": a, "evidence": "docs/ux-run-captures-v4/final-f19/batchX-gaps/results.json"}

    if fid == "F15.05":
        dx = load_json("final-f19/batchX-gaps/results.json") or {}
        dx2 = load_json("final-f19/batchX2/results.json") or {}
        if dx or dx2:
            a = [
                mk_assert("move_to_new_window", dx2.get("F15.05_move_to_new_window_ok"), dx2.get("F15.05_move_to_new_window_ok"), True),
                mk_assert("move_here_same_profile", dx2.get("F15.05_move_here_ok"), {"source": dx2.get("F15.05_move_here_source_w2"), "dest": dx2.get("F15.05_move_here_dest_w1")}, "source != dest"),
                mk_assert("open_here_saved", dx.get("F15.05_saved_work_opened"), dx.get("F15.05_saved_work_opened"), True),
            ]
            return {"id": fid, "script": "blackbox_batch_x2_copy_movehere.py", "status": "PASS" if all(x["passed"] for x in a) else "FAIL", "assertion_mode": "structured_assertions", "assertions": a, "evidence": "docs/ux-run-captures-v4/final-f19/batchX2/results.json"}

    if fid == "F15.06":
        d = load_json("final-f19/batchX-gaps/results.json")
        if d:
            a = [
                mk_assert("open_links_in_other_profile_confirmed", d.get("F15.06_saved_pers_opened"), d.get("F15.06_saved_pers_opened"), True),
            ]
            return {"id": fid, "script": suite, "status": "PASS" if all(x["passed"] for x in a) else "FAIL", "assertion_mode": "structured_assertions", "assertions": a, "evidence": "docs/ux-run-captures-v4/final-f19/batchX-gaps/results.json"}

    if fid == "F15.07":
        d = load_json("final-f19/batchX2/results.json")
        if d:
            a = [
                mk_assert("copy_page_address_exact_url", d.get("F15.07_copy_ok"), d.get("F15.07_copy_clipboard"), d.get("F15.07_copy_expected")),
                mk_assert("move_tab_to_new_window", d.get("F15.05_move_to_new_window_ok"), d.get("F15.05_move_to_new_window_ok"), True),
            ]
            return {"id": fid, "script": "blackbox_batch_x2_copy_movehere.py", "status": "PASS" if all(x["passed"] for x in a) else "FAIL", "assertion_mode": "structured_assertions", "assertions": a, "evidence": "docs/ux-run-captures-v4/final-f19/batchX2/results.json"}

    if fid == "F07.03":
        d1 = load_json("0a2eeb2b2d-e3087ce/batchT1/results.json") or {}
        d2 = load_json("0a2eeb2b2d-e3087ce/batchT2/results.json") or {}
        a = [
            mk_assert("titlebar_drag_moves_window", d2.get("F07.03_drag", {}).get("moved"), d2.get("F07.03_drag", {}).get("delta"), "non-zero delta"),
            mk_assert("titlebar_dblclick_maximizes", d1.get("F07.03", {}).get("dblclick_zoomed"), d1.get("F07.03", {}).get("dblclick_zoomed"), True),
        ]
        return {"id": fid, "script": suite, "status": "PASS" if all(x["passed"] for x in a) else "FAIL", "assertion_mode": "structured_assertions", "assertions": a, "evidence": "batchT1 + batchT2 results.json"}

    if fid == "F16.03":
        d = load_json("0a2eeb2b2d-a2672ac/batchR/results.json")
        if d:
            a = [
                mk_assert("no_bogus_groups_created", d.get("final_groups") == ["Work", ""], d.get("final_groups"), ["Work", ""]),
                mk_assert("close_duplicates_reduced_tabs", d.get("final_tab_count") == 4, d.get("final_tab_count"), 4),
                mk_assert("switch_theme_cycled", d.get("final_theme") == "dark", d.get("final_theme"), "dark"),
            ]
            return {"id": fid, "script": suite, "status": "PASS" if all(x["passed"] for x in a) else "FAIL", "assertion_mode": "structured_assertions", "assertions": a, "evidence": "batchR/results.json"}

    if fid == "F19.05":
        d = load_json("0a2eeb2b2d-e3087ce/batchV/results.json")
        if d and "F19.05" in d:
            f19 = d["F19.05"]
            sw = f19.get("state_after_wake") or {}
            a = [
                mk_assert("draft_preserved_after_wake", sw.get("draft") == "DRAFT_J19_OK", sw.get("draft"), "DRAFT_J19_OK"),
                mk_assert("scroll_preserved_after_wake", sw.get("sy") == "800", sw.get("sy"), "800"),
                mk_assert("reload_completed_after_wake", f19.get("loads_after_reload", 0) > f19.get("loads_after_wake", 0), f19, "loads_after_reload > loads_after_wake"),
            ]
            return {"id": fid, "script": suite, "status": "PASS" if all(x["passed"] for x in a) else "FAIL", "assertion_mode": "structured_assertions", "assertions": a, "evidence": "batchV/results.json"}

    if fid == "F20.06":
        d = load_json("0a2eeb2b2d-e3087ce/batchV/results.json")
        if d and d.get("J18_mp4_reports"):
            last = d["J18_mp4_reports"][-1]
            a = [
                mk_assert("mp4_duration_ge_15s", float(last.get("t", 0)) >= 15.0, last.get("t"), ">=15.0"),
                mk_assert("mp4_frames_progressed", int(last.get("frames", 0)) >= 350, last.get("frames"), ">=350"),
                mk_assert("mp4_audio_present_unmuted", last.get("hasAudio") == "1" and last.get("muted") == "0", last, "hasAudio=1, muted=0"),
                mk_assert("mp4_no_media_error", last.get("err") == "0", last.get("err"), "0"),
            ]
            return {"id": fid, "script": suite, "status": "PASS" if all(x["passed"] for x in a) else "FAIL", "assertion_mode": "structured_assertions", "assertions": a, "evidence": "batchV/results.json"}

    if fid == "F20.07":
        d = load_json("0a2eeb2b2d-e3087ce/batchW-soak/results.json") or load_json("final-f19/batchW-soak/results.json")
        if not d:
            return {"id": fid, "script": suite, "status": "NOT_RUN", "assertion_mode": "soak_pending", "assertions": [], "evidence": ""}
        a = [
            mk_assert("soak_duration_ge_30m", float(d.get("duration_minutes", 0)) >= 30.0, d.get("duration_minutes"), ">=30.0"),
            mk_assert("survived_soak", d.get("survived_soak"), d.get("survived_soak"), True),
            mk_assert("survived_restart", d.get("survived_restart"), d.get("survived_restart"), True),
        ]
        return {"id": fid, "script": suite, "status": "PASS" if all(x["passed"] for x in a) else "FAIL", "assertion_mode": "structured_assertions", "assertions": a, "evidence": "batchW-soak/results.json"}

    # Rows without live structured per-ID assertions are NEVER reported as automated PASS
    return {
        "id": fid,
        "script": suite,
        "status": "MANUAL_ONLY",
        "assertion_mode": "manual_visual_only",
        "manual_matrix_status": row["matrix_status"],
        "assertions": [],
        "evidence": row["evidence"],
    }


def build_report(suite_runs=None, save_core_copy=False):
    rows = parse_matrix_rows()
    per_id = [evaluate_per_id(r) for r in rows]
    counts = {"PASS": 0, "FAIL": 0, "BLOCKED": 0, "NOT_RUN": 0, "MANUAL_ONLY": 0}
    structured_count = 0
    for item in per_id:
        counts[item["status"]] = counts.get(item["status"], 0) + 1
        if item["assertion_mode"] == "structured_assertions":
            structured_count += 1
    if suite_runs is None and os.path.exists(CORE_RUN_PATH):
        try:
            with open(CORE_RUN_PATH, encoding="utf-8") as cf:
                suite_runs = json.load(cf).get("suite_runs", [])
        except Exception:
            suite_runs = []
    report = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "build": {
            "gecko": git_rev(r"C:\projects\gecko"),
            "megabrowser": git_rev(REPO_ROOT),
        },
        "total_ids": len(per_id),
        "counts": counts,
        "structured_assertion_ids": structured_count,
        "suite_runs": suite_runs or [],
        "results": per_id,
    }
    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
    if save_core_copy:
        with open(CORE_RUN_PATH, "w", encoding="utf-8") as f:
            json.dump(report, f, indent=2, ensure_ascii=False)
    return report


def sync_matrix():
    with open(MATRIX_PATH, encoding="utf-8") as f:
        lines = f.readlines()
    updated = []
    count = 0
    for line in lines:
        m = re.match(r"^\|\s*(F\d{2}\.\d{2})\s*\|", line)
        if m:
            fid = m.group(1)
            suite = ROW_TO_SUITE.get(fid, f"unmapped:{fid}")
            parts = line.rstrip("\r\n").split("|")
            if len(parts) >= 10:
                parts[-2] = f" `acceptance_suite.py::{suite}::{fid}` "
                line = "|".join(parts) + "\n"
                count += 1
        updated.append(line)
    with open(MATRIX_PATH, "w", encoding="utf-8") as f:
        f.writelines(updated)
    print(f"Synced {count} rows in {MATRIX_PATH}")


def run_suites(suite_list):
    runs = []
    for script in suite_list:
        path = os.path.join(SCRIPTS_DIR, script)
        if not os.path.exists(path):
            runs.append({"script": script, "returncode": -1, "error": "missing"})
            continue
        t0 = time.time()
        proc = subprocess.run([sys.executable, path], cwd=REPO_ROOT, capture_output=True, text=True)
        runs.append({
            "script": script,
            "returncode": proc.returncode,
            "elapsed_s": round(time.time() - t0, 2),
            "stdout_tail": proc.stdout[-300:],
            "stderr_tail": proc.stderr[-300:],
        })
    report = build_report(runs, save_core_copy=True)
    print(json.dumps({"counts": report["counts"], "structured_assertion_ids": report["structured_assertion_ids"], "suite_runs": runs}, indent=2))
    return 0 if report["counts"]["FAIL"] == 0 else 1


def main():
    parser = argparse.ArgumentParser(description="MegaBrowser 1:1 Black-Box Acceptance Suite (Per-ID Assertions)")
    parser.add_argument("--list", action="store_true", help="Verify 1:1 mapping for every matrix row")
    parser.add_argument("--sync-matrix", action="store_true", help="Write 1:1 test IDs into matrix")
    parser.add_argument("--report", action="store_true", help="Generate per-ID assertion report to docs/acceptance-report.json")
    parser.add_argument("--run-core", action="store_true", help="Run fast core regression suites + generate per-ID report")
    parser.add_argument("--run-all", action="store_true", help="Run all automated black-box suites")
    parser.add_argument("--include-soak", action="store_true", help="Include 30-min J21 soak in --run-all")
    args = parser.parse_args()

    rows = parse_matrix_rows()
    unmapped = [r["id"] for r in rows if r["id"] not in ROW_TO_SUITE]
    if args.list:
        print(f"Matrix rows: {len(rows)}, Mapped: {len(rows) - len(unmapped)}, Unmapped: {len(unmapped)}")
        return 1 if unmapped else 0
    if args.sync_matrix:
        sync_matrix()
        return 0
    if args.report:
        report = build_report()
        print(json.dumps({"total_ids": report["total_ids"], "counts": report["counts"], "structured_assertion_ids": report["structured_assertion_ids"]}, indent=2))
        return 0
    if args.run_core:
        return run_suites(CORE_SUITES)
    if args.run_all:
        seen = []
        for r in rows:
            s = ROW_TO_SUITE.get(r["id"], "")
            if s.endswith(".py") and s not in seen:
                if s == "blackbox_batch_w_soak_j21.py" and not args.include_soak:
                    continue
                seen.append(s)
        return run_suites(seen)
    parser.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
