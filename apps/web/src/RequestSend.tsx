import { PageTitle } from "./Shell";
import type { C, Req } from "./RequestsState";
import { CheckCard, RequestHead, SendCard, TargetsCard } from "./RequestsParts";

/** The page "Send a request again": one kept request, the test environments, the answer. */
export function SendAgainPage({ c, request }: { c: C; request: Req }) {
  return (
    <div className="rq">
      <PageTitle title="Send a request again" pill={<>This app only: <b>{c.app}</b></>} lead="A kept request, sent to a test environment you listed." />
      <RequestHead request={request} right={<button type="button" onClick={() => c.setScreen("")}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>Back to the request</button>} />
      <SendCard c={c} request={request} />
      <TargetsCard c={c} />
      <CheckCard c={c} />
    </div>
  );
}
