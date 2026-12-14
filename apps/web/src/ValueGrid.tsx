import { asObject } from "@lupa/core";

/** One value: an object opens into its fields (three levels at most); everything else is text. */
export function ValueNode({ value, depth = 0 }: { value: unknown; depth?: number }) {
  const text = String(value);
  const object = depth < 3 ? asObject(text) : null;
  if (!object) return <span className={"vv" + (text === "***" ? " masked" : text === "null" ? " nul" : "")}>{text}</span>;
  return (
    <div className="vobj">
      <span className="vtype">{object.type}</span>
      <div className="vgrid">
        {object.fields.map(([name, inner]) => (
          <span key={name} style={{ display: "contents" }}><span className="vk">{name}</span><ValueNode value={inner} depth={depth + 1} /></span>
        ))}
        {object.more && (
          <><span className="vk">…</span><span className="vv nul">{typeof object.more === "string" ? object.more.replace(/^\+/, "") + " not shown" : "more fields not shown"}</span></>
        )}
      </div>
    </div>
  );
}

/** Captured variables, one per row: the name on the left, the value on the right. */
export function VarTable({ vals, tone }: { vals: Iterable<[string, string]>; tone?: string }) {
  return (
    <div className={"vgrid vtop" + (tone ? " " + tone : "")}>
      {[...vals].filter(([name]) => name !== "this").map(([name, value]) => (
        <span key={name} style={{ display: "contents" }}><span className="vk">{name}</span><ValueNode value={value} /></span>
      ))}
    </div>
  );
}
