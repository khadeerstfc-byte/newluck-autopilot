// Quick first grading from the form/enquiry alone, before the customer has chatted.
// The AI re-grades after every WhatsApp reply.

const SOURCE_POINTS = {
  "IndiaMART (Buy Lead)": 15,
  IndiaMART: 20,
  "IndiaMART (Call)": 25,
  Justdial: 20,
  "Google Ads": 20,
  "Facebook Ads": 10,
  "Instagram Ads": 10,
  Website: 20,
  "WhatsApp Ad": 25,
};

const HOT_WORDS =
  /\b(urgent|urgently|asap|immediately|today|tomorrow|this week|quotation|quote|best price|rate|bulk|order|purchase|buy now|requirement of|need \d+)\b/i;
const QTY = /\b\d+\s*(pcs|pieces|units|nos|kg|kgs|ton|tons|tonnes|litre|liters|boxes|sets|sq ?ft|meters?|mtrs?)\b/i;

export function initialScore(lead) {
  let score = 0;
  for (const s of lead.sources) score = Math.max(score, SOURCE_POINTS[s] ?? 10);
  const text = lead.enquiries.map((e) => e.text).join(" ");
  if (HOT_WORDS.test(text)) score += 30;
  if (QTY.test(text)) score += 25;
  if (lead.email) score += 5;
  if (lead.city) score += 5;
  if (lead.enquiries.length > 1) score += 15; // enquired more than once / from several places
  return score;
}

export function priorityFromScore(score) {
  if (score >= 70) return "hot";
  if (score >= 35) return "warm";
  return "cold";
}
