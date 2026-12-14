import io
import json
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
import redis

import main
from main import clean_research_text, is_within_cutoff, parse_match_reply, parse_score
from tests.conftest import _redis_mock, _anthropic_mock


def _msg(text: str):
    """Build a minimal mock Anthropic message response."""
    m = MagicMock()
    m.content = [MagicMock(text=text)]
    return m


# ── Health ───────────────────────────────────────────────────────────────────

def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


# ── Rate limiting ─────────────────────────────────────────────────────────────

def test_rate_limit_blocks_over_limit(client):
    _redis_mock.incr.return_value = main.RATE_LIMIT_PER_HOUR + 1
    r = client.get("/jobs/fetch/status/abc")
    assert r.status_code == 429


def test_rate_limit_allows_at_limit(client):
    _redis_mock.incr.return_value = main.RATE_LIMIT_PER_HOUR
    _redis_mock.get.return_value = json.dumps({"status": "done"}).encode()
    r = client.get("/jobs/fetch/status/abc")
    assert r.status_code == 200


def test_health_is_not_rate_limited(client):
    _redis_mock.incr.return_value = main.RATE_LIMIT_PER_HOUR + 100
    r = client.get("/health")
    assert r.status_code == 200


def test_rate_limit_fails_open_when_redis_down(client):
    _redis_mock.incr.side_effect = redis.ConnectionError("down")
    _redis_mock.get.side_effect = redis.ConnectionError("down")
    _anthropic_mock.messages.create.return_value = _msg("SCORE: 70\nREASON: ok")
    r = client.post("/match", json={
        "job_description": "Backend engineer", "resume_bullets": "Built APIs", "job_area": "SWE",
    })
    assert r.status_code == 200
    assert r.json()["score"] == 70


def test_rate_limit_uses_last_forwarded_hop(client):
    client.get("/jobs/fetch/status/abc", headers={"X-Forwarded-For": "1.1.1.1, 9.9.9.9"})
    assert _redis_mock.incr.call_args[0][0] == "rate:9.9.9.9"


# ── /match ────────────────────────────────────────────────────────────────────

def test_match_returns_cached(client):
    _redis_mock.get.return_value = json.dumps({"score": 85, "reason": "Strong fit"}).encode()
    r = client.post("/match", json={
        "job_description": "Backend engineer", "resume_bullets": "Built APIs", "job_area": "SWE",
    })
    assert r.status_code == 200
    assert r.json()["score"] == 85
    assert r.json()["reason"] == "Strong fit"


def test_match_parses_llm_response(client):
    _redis_mock.get.return_value = None
    _anthropic_mock.messages.create.return_value = _msg("SCORE: 72\nREASON: Good technical fit but missing k8s.")
    r = client.post("/match", json={
        "job_description": "Backend engineer", "resume_bullets": "Built APIs", "job_area": "SWE",
    })
    assert r.status_code == 200
    assert r.json()["score"] == 72
    assert "fit" in r.json()["reason"].lower()


# ── /match/score ──────────────────────────────────────────────────────────────

def test_quick_match_score(client):
    _redis_mock.get.return_value = None
    _anthropic_mock.messages.create.return_value = _msg("88")
    r = client.post("/match/score", json={
        "job_description": "Full stack role", "resume_bullets": "Built Next.js apps",
    })
    assert r.status_code == 200
    assert r.json()["score"] == 88


def test_quick_match_score_cached(client):
    _redis_mock.get.return_value = json.dumps({"score": 55}).encode()
    r = client.post("/match/score", json={
        "job_description": "Full stack role", "resume_bullets": "Built Next.js apps",
    })
    assert r.status_code == 200
    assert r.json()["score"] == 55


# ── /tailor ───────────────────────────────────────────────────────────────────

def test_tailor_cache_hit(client):
    _redis_mock.get.return_value = json.dumps("• Built scalable APIs").encode()
    r = client.post("/tailor", json={
        "job_description": "Backend role", "resume_bullets": "Built APIs", "job_area": "SWE",
    })
    assert r.status_code == 200
    assert r.json()["cached"] is True


def test_tailor_cache_miss(client):
    _redis_mock.get.return_value = None
    _anthropic_mock.messages.create.return_value = _msg("• Built scalable APIs\n• Deployed microservices")
    r = client.post("/tailor", json={
        "job_description": "Backend role", "resume_bullets": "Built APIs", "job_area": "SWE",
    })
    assert r.status_code == 200
    assert r.json()["cached"] is False
    assert "Built" in r.json()["tailored_bullets"]


# ── /extract-job-info ─────────────────────────────────────────────────────────

def test_extract_job_info_parses_response(client):
    _redis_mock.get.return_value = None
    _anthropic_mock.messages.create.return_value = _msg("JOB_TITLE: Senior Engineer\nCOMPANY: Acme Corp")
    r = client.post("/extract-job-info", json={"job_description": "Senior Engineer at Acme Corp..."})
    assert r.status_code == 200
    assert r.json()["job_title"] == "Senior Engineer"
    assert r.json()["company_name"] == "Acme Corp"


def test_extract_job_info_handles_null(client):
    _redis_mock.get.return_value = None
    _anthropic_mock.messages.create.return_value = _msg("JOB_TITLE: null\nCOMPANY: null")
    r = client.post("/extract-job-info", json={"job_description": "Unknown posting"})
    assert r.status_code == 200
    assert r.json()["job_title"] is None
    assert r.json()["company_name"] is None


# ── /jobs/fetch/status ────────────────────────────────────────────────────────

def test_fetch_status_not_found(client):
    _redis_mock.get.return_value = None
    r = client.get("/jobs/fetch/status/nonexistent")
    assert r.status_code == 404


def test_fetch_status_running(client):
    payload = {"status": "running", "page": 3, "total_pages": 10, "fetched": 30}
    _redis_mock.get.return_value = json.dumps(payload).encode()
    r = client.get("/jobs/fetch/status/abc123")
    assert r.status_code == 200
    assert r.json()["status"] == "running"
    assert r.json()["fetched"] == 30


def test_fetch_status_done(client):
    payload = {"status": "done", "page": 10, "total_pages": 10, "fetched": 87}
    _redis_mock.get.return_value = json.dumps(payload).encode()
    r = client.get("/jobs/fetch/status/abc123")
    assert r.status_code == 200
    assert r.json()["status"] == "done"


# ── /jobs/fetch (start) ───────────────────────────────────────────────────────

def test_start_fetch_returns_task_id(client):
    r = client.post("/jobs/fetch", json={"job_area": "Software Engineering"})
    assert r.status_code == 200
    assert "task_id" in r.json()
    assert len(r.json()["task_id"]) == 8
    assert "session_id" in r.json()
    assert "session_name" in r.json()


# ── /jobs/results ─────────────────────────────────────────────────────────────

def test_get_results_no_db(client):
    """Returns 503 when DATABASE_URL is not set."""
    with patch("db.get_conn", side_effect=RuntimeError("DATABASE_URL is not configured")):
        r = client.get("/jobs/results?resume_hash=abc&session_id=sess1&min_score=0")
    assert r.status_code == 503


def test_get_results_returns_jobs(client):
    mock_conn = MagicMock()
    mock_cursor = MagicMock()
    mock_conn.cursor.return_value.__enter__ = MagicMock(return_value=mock_cursor)
    mock_conn.cursor.return_value.__exit__ = MagicMock(return_value=False)
    mock_cursor.fetchall.return_value = [
        {"id": "j1", "title": "SWE", "company": "Acme", "location": "SF, CA",
         "salary": None, "url": "https://example.com", "posted_at": "2025-01-01",
         "description": "Build stuff", "score": 85},
    ]

    with patch("db.get_conn", return_value=mock_conn):
        r = client.get("/jobs/results?resume_hash=abc123&session_id=sess1&min_score=0")

    assert r.status_code == 200
    assert r.json()["total"] == 1
    assert r.json()["jobs"][0]["score"] == 85


# ── Parsing helpers ──────────────────────────────────────────────────────────

@pytest.mark.parametrize("text,expected", [
    ("85", 85),
    (" 72\n", 72),
    ("Score: 64", 64),
    ("150", 100),
    ("0", 0),
])
def test_parse_score(text, expected):
    assert parse_score(text) == expected


def test_parse_score_rejects_no_number():
    with pytest.raises(ValueError):
        parse_score("I can't score this")


def test_parse_match_reply_tolerates_markdown_and_multiline_reason():
    reply = "**SCORE:** 78\n\n**REASON:** Strong Python background.\nMissing Kubernetes."
    assert parse_match_reply(reply) == {
        "score": 78, "reason": "Strong Python background. Missing Kubernetes.",
    }


def test_parse_match_reply_lowercase():
    assert parse_match_reply("score: 40\nreason: weak fit")["score"] == 40


def test_is_within_cutoff_handles_naive_timestamp():
    from datetime import timedelta
    assert is_within_cutoff("2000-01-01T00:00:00", timedelta(days=1)) is False


def test_is_within_cutoff_missing_or_bad_date_is_kept():
    from datetime import timedelta
    assert is_within_cutoff(None, timedelta(days=1)) is True
    assert is_within_cutoff("not a date", timedelta(days=1)) is True


def test_clean_research_text_joins_citation_blocks():
    blocks = [
        SimpleNamespace(type="text", text="Let me search for that. "),
        SimpleNamespace(type="server_tool_use", id="x"),
        SimpleNamespace(type="text", text="• Raised a **Series B**"),
        SimpleNamespace(type="text", text=" — mention growth.\n• Launched X — reference it."),
    ]
    out = clean_research_text(blocks)
    assert out.startswith("• Raised a Series B — mention growth.")
    assert "Launched X" in out
    assert "Let me search" not in out


# ── /match error handling ────────────────────────────────────────────────────

def test_match_unexpected_format_returns_502(client):
    _anthropic_mock.messages.create.return_value = _msg("I'd rather not score this.")
    r = client.post("/match", json={
        "job_description": "Backend engineer", "resume_bullets": "Built APIs", "job_area": "SWE",
    })
    assert r.status_code == 502


def test_quick_match_unexpected_format_returns_502(client):
    _anthropic_mock.messages.create.return_value = _msg("n/a")
    r = client.post("/match/score", json={"job_description": "x", "resume_bullets": "y"})
    assert r.status_code == 502


# ── /draft ───────────────────────────────────────────────────────────────────

def test_draft_accepts_nulls_and_omits_missing_name(client):
    _anthropic_mock.messages.create.return_value = _msg("Hi team,\n\nHello.")
    r = client.post("/draft", json={
        "job_description": "Backend role", "tailored_bullets": None,
        "first_name": None, "last_name": None, "company_research": None,
    })
    assert r.status_code == 200
    system = _anthropic_mock.messages.create.call_args.kwargs["system"]
    assert "None" not in system


def test_draft_signs_off_with_name(client):
    _anthropic_mock.messages.create.return_value = _msg("Hi")
    client.post("/draft", json={
        "job_description": "Backend role", "first_name": "Ada", "last_name": "Lovelace",
        "output_type": "cover_letter",
    })
    system = _anthropic_mock.messages.create.call_args.kwargs["system"]
    assert "Sign off as Ada Lovelace." in system


# ── /research ────────────────────────────────────────────────────────────────

def test_research_resumes_after_pause_turn(client):
    paused = SimpleNamespace(stop_reason="pause_turn", content=[SimpleNamespace(type="server_tool_use", id="s1")])
    done = SimpleNamespace(stop_reason="end_turn", content=[
        SimpleNamespace(type="text", text="• Fact one"),
        SimpleNamespace(type="text", text=" — use it."),
    ])
    _anthropic_mock.messages.create.side_effect = [paused, done]
    r = client.post("/research", json={"company_name": "Acme"})
    assert r.status_code == 200
    assert r.json()["summary"] == "• Fact one — use it."
    assert _anthropic_mock.messages.create.call_count == 2


# ── /extract ─────────────────────────────────────────────────────────────────

def test_extract_rejects_unsupported_type(client):
    r = client.post("/extract", files={"file": ("resume.txt", b"hello", "text/plain")})
    assert r.status_code == 400


def test_extract_rejects_corrupt_pdf(client):
    r = client.post("/extract", files={"file": ("resume.pdf", b"not really a pdf", "application/pdf")})
    assert r.status_code == 400


def test_extract_rejects_oversized_file(client):
    big = b"0" * (main.MAX_UPLOAD_BYTES + 1)
    r = client.post("/extract", files={"file": ("resume.pdf", big, "application/pdf")})
    assert r.status_code == 413


def test_extract_docx_includes_tables(client):
    from docx import Document
    doc = Document()
    doc.add_paragraph("Jane Doe")
    table = doc.add_table(rows=1, cols=2)
    table.rows[0].cells[0].text = "Acme Corp"
    table.rows[0].cells[1].text = "Built payment APIs"
    buf = io.BytesIO()
    doc.save(buf)
    r = client.post("/extract", files={"file": ("resume.docx", buf.getvalue(),
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document")})
    assert r.status_code == 200
    text = r.json()["text"]
    assert "Jane Doe" in text and "Acme Corp" in text and "Built payment APIs" in text


# ── /jobs/fetch validation ───────────────────────────────────────────────────

def test_start_fetch_rejects_too_many_pages(client):
    r = client.post("/jobs/fetch", json={"job_area": "SWE", "max_page": 500})
    assert r.status_code == 422


# ── /jobs/match ──────────────────────────────────────────────────────────────

def _fake_conn(unscored_rows):
    """A DB connection whose cursor returns the given unscored rows.

    Tests patch JSEARCH_API_KEY to None, so description enrichment is
    skipped and the unscored-jobs query is the only fetchall()."""
    conn = MagicMock()
    cur = MagicMock()
    conn.cursor.return_value.__enter__ = MagicMock(return_value=cur)
    conn.cursor.return_value.__exit__ = MagicMock(return_value=False)
    cur.fetchall.return_value = unscored_rows
    return conn, cur


def test_db_match_does_not_store_failed_scores(client):
    rows = [{"id": "j1", "description": "x" * 60}, {"id": "j2", "description": "y" * 60}]
    conn, cur = _fake_conn(rows)

    def create(**kwargs):
        if "x" * 60 in kwargs["messages"][0]["content"][1]["text"]:
            return _msg("80")
        raise RuntimeError("rate limited")
    _anthropic_mock.messages.create.side_effect = create

    with patch("db.get_conn", return_value=conn), patch.object(main, "JSEARCH_API_KEY", None):
        r = client.post("/jobs/match", json={"resume_bullets": "Built APIs", "session_id": "s1"})

    assert r.status_code == 200
    assert r.json()["scored"] == 1
    assert r.json()["failed"] == 1
    inserts = [c for c in cur.execute.call_args_list if "INSERT INTO job_scores" in c[0][0]]
    assert [c[0][1][0] for c in inserts] == ["j1"]


def test_db_match_all_failures_returns_502(client):
    conn, _ = _fake_conn([{"id": "j1", "description": "x" * 60}])
    _anthropic_mock.messages.create.side_effect = RuntimeError("bad key")
    with patch("db.get_conn", return_value=conn), patch.object(main, "JSEARCH_API_KEY", None):
        r = client.post("/jobs/match", json={"resume_bullets": "Built APIs", "session_id": "s1"})
    assert r.status_code == 502


# ── _run_fetch ───────────────────────────────────────────────────────────────

def test_run_fetch_skips_jobs_without_id_and_enriches_after_v2():
    conn = MagicMock()
    cur = MagicMock()
    cur.rowcount = 1
    cur.fetchall.return_value = []
    conn.cursor.return_value.__enter__ = MagicMock(return_value=cur)
    conn.cursor.return_value.__exit__ = MagicMock(return_value=False)

    v2 = MagicMock()
    v2.json.return_value = {"data": [
        {"job_id": "a", "job_title": "SWE", "job_city": None, "job_state": None, "job_is_remote": True},
        {"job_title": "No id"},
    ]}
    req = main.FetchRequest(job_area="SWE", max_page=2)

    with patch("db.get_conn", return_value=conn), \
         patch.object(main.requests, "get", return_value=v2) as get, \
         patch.object(main, "JSEARCH_API_KEY", "k"):
        main._run_fetch("t1", "s1", req)

    # V2 succeeded, so V1 pagination should not run.
    assert get.call_count == 1
    job_inserts = [c for c in cur.execute.call_args_list if "INSERT INTO jobs" in c[0][0]]
    assert len(job_inserts) == 1
    assert job_inserts[0][0][1][3] == "Remote"  # location, not "None, None"
    # Enrichment query ran even though V2 succeeded.
    assert any("length(j.description) < 50" in c[0][0] for c in cur.execute.call_args_list)
    final_status = json.loads(_redis_mock.setex.call_args[0][2])
    assert final_status["status"] == "done"
    assert final_status["fetched"] == 1
