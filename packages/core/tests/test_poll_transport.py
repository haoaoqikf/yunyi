import httpx
import pytest
from yunyi_core.errors import UserError
from yunyi_core.followup import GitHub, history


def test_github_conditional_requests_pages_and_scope():
    api = GitHub("sample")
    api.client.close()
    seen = []

    def handle(request):
        seen.append((request.method, request.url.host, request.url.params.get("page")))
        if request.headers.get("if-none-match"):
            return httpx.Response(304)
        if request.url.path == "/bad":
            return httpx.Response(
                200, json=[], headers={"Link": '<https://other.example/p>; rel="next"'}
            )
        headers = {"ETag": '"page"'}
        if "page" not in request.url.params:
            headers["Link"] = '<https://api.github.com/reviews?page=2>; rel="next"'
            return httpx.Response(200, json=[1], headers=headers)
        return httpx.Response(200, json=[2], headers=headers)

    api.client = httpx.Client(
        base_url="https://api.github.com", transport=httpx.MockTransport(handle)
    )
    try:
        assert list(api.pages("/reviews")) == list(api.pages("/reviews")) == [1, 2]
        with pytest.raises(UserError):
            list(api.pages("/bad"))
        assert all(
            method == "GET" and host == "api.github.com" for method, host, _ in seen
        )
    finally:
        api.client.close()


def test_dismissed_review_reconstructed_across_outage():
    pr = {"state": "open", "head": {"sha": "a"}, "updated_at": "2026-11-03T12:00:00Z"}
    rows = history(
        pr,
        [
            {
                "event": "committed",
                "committer": {"date": "2026-11-01T12:00:00Z"},
                "sha": "a",
            },
            {
                "event": "review_dismissed",
                "created_at": "2026-11-03T12:00:00Z",
                "id": 9,
                "dismissed_review": {"review_id": 1, "state": "changes_requested"},
            },
        ],
        [
            {
                "state": "DISMISSED",
                "id": 1,
                "commit_id": "a",
                "user": {"login": "reviewer"},
                "submitted_at": "2026-11-02T12:00:00Z",
            }
        ],
    )
    assert [r[2] for r in rows] == ["等待审查", "需要修改", "等待审查", "等待审查"]
