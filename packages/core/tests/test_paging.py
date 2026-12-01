from yunyi_core.conversation import timeline


def test_history_pages_and_item_anchor(store):
    with store.connect() as db:
        db.execute("INSERT INTO item(id,reason) VALUES ('demo/repo#12','等待')")
        db.executemany(
            "INSERT INTO message(role,body,status,item) VALUES ('用户',?,'完成',?)",
            [(str(i), "demo/repo#12" if i == 2 else None) for i in range(10000)],
        )
        page = timeline(db)
        assert len(page["messages"]) == 100 and page["older"] and not page["newer"]
        assert page["messages"][-1]["id"] == 10000
        old = timeline(db, page["items"][0]["last_message"])
        assert [m["id"] for m in old["messages"]] == [1, 2, 3]
        assert old["newer"] and not old["older"]
