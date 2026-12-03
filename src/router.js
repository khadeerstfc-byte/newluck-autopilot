// Picks which sales manager gets a hot lead: product match → city match → round robin.
import { loadSalesTeam } from "./config.js";
import { getMeta, setMeta } from "./store.js";

const matches = (list, text) =>
  (list || []).some((word) => word && text.toLowerCase().includes(String(word).toLowerCase()));

export function pickManager(lead) {
  const team = loadSalesTeam();
  if (!team.length) return null;

  const productText = [lead.product, lead.requirement, ...lead.enquiries.map((e) => e.text)].join(" ");
  let pool = team.filter((m) => matches(m.products, productText));
  if (!pool.length) pool = team.filter((m) => matches(m.cities, lead.city || ""));
  if (!pool.length) pool = team.filter((m) => !m.products?.length && !m.cities?.length);
  if (!pool.length) pool = team;

  const counter = getMeta("roundRobin", 0);
  setMeta("roundRobin", counter + 1);
  return pool[counter % pool.length];
}
