"""Exercise repeated account switches and the seeded non-first-run sign-in form.

    python3 tests/react_sign_in.py   # needs LUPA_JAR (see harness.py)
"""
import os
import sys

from harness import READER, TOKEN, Stack

PORT = 20000 + os.getpid() % 10000

with Stack(PORT, PORT + 10000, demo=False, password_account=True) as s:
    pg = s.page
    pg.goto(s.web)
    pg.get_by_role("heading", name="Sign in", exact=True).wait_for()
    s.check(not pg.get_by_role("heading", name="Create the first account").count(),
            "a disposable server with a seeded password account is not in first-run mode")
    for i in range(12):
        token = TOKEN if i % 2 == 0 else READER
        with pg.expect_response(lambda response: response.url == s.server + "/me"
                                and response.request.method == "GET") as login:
            s.sign_in(token)
        profile = login.value.json()
        s.check(profile["name"] == ("admin" if token == TOKEN else "reader")
                and profile["write"] == (token == TOKEN)
                and pg.evaluate("sessionStorage.getItem('lupa.session')") == token,
                "switch %d persisted the expected identity and role" % (i + 1))
        pg.goto(s.web + "#/all")
    result = s.finish()

sys.exit(result)
