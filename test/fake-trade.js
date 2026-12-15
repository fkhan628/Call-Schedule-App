// Atomic transport double for SE-K, X5 and X20. No service or database calls.
module.exports = function tradeTransport(table, request, hooks = {}) {
  const original = table.fetch, calls = [], decision = { ...request };
  const reply = (status, value) => ({ status, ok: status === 200, json: async () => value, text: async () => JSON.stringify(value) });
  table.fetch = async (url, init = {}) => {
    if (url.includes("/shift_trade_requests?")) {
      calls.push({ url, method: init.method || "GET" });
      // Exercise the old two-step path on the parent, including a conflict after the decision.
      if (init.method === "PATCH" && decision.status === "pending") {
        Object.assign(decision, JSON.parse(init.body));
        if (hooks.before) await hooks.before(decision);
        return reply(200, [decision]);
      }
      return init.method === "GET" ? reply(200, [decision]) : reply(400, {});
    }
    if (!url.endsWith("/rpc/accept_shift_trade")) return original(url, init);
    const { p_request: tap, p_weeks: weeks, p_stamp: stamp, p_cascades: cascades } = JSON.parse(init.body);
    calls.push({ url, method: init.method, headers: init.headers, weeks, cascades, tap });
    if (hooks.before) await hooks.before(decision);
    if (hooks.missing) return reply(404, {code:"PGRST202"});
    if (hooks.failed) return reply(500, {});
    if (init.method !== "POST" || decision.status !== "pending" || decision.id !== tap.id || !weeks.length ||
        new Set(weeks.map(w => w.week_monday)).size !== weeks.length || weeks.some(w => {
          const row = table.get(w.week_monday);
          return !row || row.version !== w.version || row.updated_at !== w.updated_at;
        })) return reply(409, {code:"PT409"});
    for (const w of weeks) table.put({...w, version:w.version+1, updated_at:stamp, updated_by:"s2"});
    Object.assign(decision, {status:"accepted", reviewed_at:stamp});
    const receipt = {...decision, weeks:weeks.map(w => table.get(w.week_monday))};
    if (hooks.after) await hooks.after(receipt);
    if (hooks.lost) throw Error("lost after commit");
    return reply(200, receipt);
  };
  return {calls,decision};
};
