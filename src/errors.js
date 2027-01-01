import { length, rate } from "./rates.js";
import path from "node:path";
import { home, short, stuck } from "./files.js";
import { names as apps } from "./providers/apps/list.js";

export const names = { anthropic: "Anthropic", openai: "OpenAI", gemini: "Gemini", ollama: "Ollama", chatgpt: "ChatGPT", openrouter: "OpenRouter", lmstudio: "LM Studio", ...apps };

const plan = {
  subscription_sharing_usage_limit_exceeded: ["Your ChatGPT plan's usage limit is reached.", "The limit is shared with ChatGPT and other apps. Check ChatGPT settings → Usage, then send the message again."],
  subscription_sharing_usage_unavailable: ["ChatGPT plan usage isn't available right now.", "mun tries again in a minute.", 60000],
  subscription_sharing_user_unavailable: ["ChatGPT plan usage isn't available right now.", "mun tries again in a minute.", 60000],
  subscription_sharing_user_not_eligible: ["This ChatGPT account can't share its plan with apps.", "Plan usage works with Plus and Pro. You can use an API key instead."],
  subscription_sharing_invalid_user: ["ChatGPT didn't accept this sign-in.", "Sign in with ChatGPT again on the API Keys page."],
};

function parse(err) {
  if (err.error && typeof err.error === "object") return err.error;
  const s = String(err.message || "");
  const i = s.indexOf("{");
  if (i < 0) return null;
  try {
    return JSON.parse(s.slice(i));
  } catch {
    return null;
  }
}

export function facts(err) {
  const info = parse(err);
  const e = info?.error && typeof info.error === "object" ? info.error : info || {};
  const code = typeof e.code === "number" ? e.code : 0;
  return { status: Number(err.status) || code || "", kind: [e.type, e.status, code ? "" : e.code, e.param].filter((x) => typeof x === "string" && x).join(" "), text: String(e.message || (typeof info?.error === "string" && info.error) || err.message || "") };
}

function reset(err, provider) {
  const r = rate(provider, err.headers);
  if (r?.used >= 100) return r.until - Date.now();
  const at = provider === "openrouter" && Number(err.headers?.get?.("x-ratelimit-reset"));
  return at ? (at > 1e11 ? at : at * 1000) - Date.now() : 0;
}

function delay(err, details, provider) {
  const info = details.find((d) => d.retryDelay);
  if (info) return parseFloat(info.retryDelay) * 1000;
  const h = err.headers?.get?.("retry-after") ?? err.headers?.["retry-after"];
  if (h) return isNaN(h) ? Date.parse(h) - Date.now() : h * 1000;
  const m = String(err.message).match(/try again in ((?:[\d.]+\s*(?:ms|h|m|s)[a-z]*\s*)+)/i);
  if (m) return length(m[1]);
  const wait = reset(err, provider);
  return wait > 0 && wait < 32 * 864e5 ? wait : 60000;
}

export function span(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

function per(id = "") {
  if (/day/i.test(id)) return "a day";
  if (/minute/i.test(id)) return "a minute";
  if (/hour/i.test(id)) return "an hour";
  return "";
}

export const disk = stuck;

// local.js says here when the ollama that runs is the one mun downloaded, which nobody can update by hand
export const own = { ollama: () => false };

const spent = /spend_limit|openrouter_key_limit|usage_limit_exceeded|reached your (specified )?(workspace )?API usage limits|spending cap/i;
const barred = /misalignment_policy|bio_policy|cyber_policy|content_policy|invalid_prompt|\brefusal\b/;

// a download, where the advice about a message doesn't fit
function getting(text, model, away) {
  if (/no space left|not enough space/i.test(text)) return [`Your disk is full, so ${model} couldn't download.`, "Free up some space, then try again. It goes on from where it stopped."];
  if (/manifest: file does not exist|invalid model name/i.test(text)) return [`Ollama has no model called ${model}.`, "Check its name on ollama.com."];
  if (/manifest: (?:429|5\d\d)/.test(text)) return [`Ollama's site can't send ${model} right now.`, "Try again in a few minutes."];
  if (/digest mismatch/i.test(text)) return [`The download of ${model} was broken.`, "Download it again."];
  if (/permission denied|access is denied/i.test(text)) return [`Ollama isn't allowed to save ${model} in its models folder.`, "Check who owns that folder, then try again."];
  if (unsafe.test(text)) return [`Couldn't make a safe connection to download ${model}.`, network];
  if (away || /dial tcp|no such host|timeout|connection re(?:set|fused)|unexpected EOF/i.test(text)) return [`Couldn't reach the download of ${model}.`, "Check your internet, then try again. It goes on from where it stopped."];
  return null;
}

const unsafe = /x509|failed to verify certificate|self.signed certificate|unable to (?:verify|get) .*certificate|certificate has expired|ERR_TLS_|SELF_SIGNED_CERT|CERT_HAS_EXPIRED|UNABLE_TO_/i;
const network = "A firewall, an antivirus or a hotel's sign-in page can be in the way. Try another network.";

function loads(text, model) {
  const [, want, has] = /requires more system memory \((.+?)\) than is available \((.+?)\)/i.exec(text) || [];
  if (want) return [`${model} needs ${want.replace("GiB", "GB")} of memory and ${has.replace("GiB", "GB")} is free.`, "Close other programs and send the message again, or pick a smaller model.", true];
  if (/more system memory|out of memory|unable to allocate|failed to allocate|insufficient memory/i.test(text)) return [`${model} needs more memory than this computer has free.`, "Close other programs and send the message again, or pick a smaller model.", true];
  if (/newer version of ollama|unknown model architecture|unsupported model architecture/i.test(text) && own.ollama()) return [`${model} needs a newer Ollama than the one mun downloaded.`, `Quit mun, delete ${short(path.join(home, "ollama"))}, open mun again and download ${model}. mun then gets the newest Ollama. Your models stay.`];
  if (/newer version of ollama|unknown model architecture|unsupported model architecture/i.test(text)) return [`${model} needs a newer Ollama.`, "Update Ollama, then send the message again. Or pick another model."];
  if (/unable to load model|error loading model|failed to load model/i.test(text)) return [`Ollama couldn't load ${model}.`, "Its download may be broken. Download it again, or pick another model."];
  if (/server busy|maximum pending requests/i.test(text)) return ["Ollama is busy with other requests.", "Send the message again in a moment."];
  if (/does not support (chat|generate)/i.test(text)) return [`${model} can't chat.`, "Pick another model."];
  if (/timed out waiting for .*(runner|server)/i.test(text)) return [`Ollama took too long to load ${model}.`, "Close other programs and send the message again, or pick a smaller model.", true];
  if (/(runner|server) .*(terminated|unexpectedly stopped)|while running the model/i.test(text)) return [`Ollama stopped while it ran ${model}.`, "It may have run out of memory. Close other programs and send the message again, or pick a smaller model.", true];
  return null;
}

const clouds = ["anthropic", "openai", "gemini", "chatgpt", "openrouter"];
const nowhere = /\b(ECONNRESET|EPIPE|ENETDOWN|ENETUNREACH|EHOSTDOWN|EHOSTUNREACH|EADDRNOTAVAIL|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)\b/;
const codes = (err) => [err?.code, err?.cause?.code, err?.cause?.cause?.code].join(" ");
const said = (err) => [err?.message, err?.cause?.message, err?.cause?.cause?.message].join(" ");

export function explain(err, key, model) {
  const who = names[key.provider] || ((key.app || key.provider === "custom") && key.label) || key.provider;
  const info = parse(err);
  const e = info?.error && typeof info.error === "object" ? info.error : info || {};
  const status = err.status || (typeof e.code === "number" ? e.code : 0);
  const kind = `${e.type || ""} ${e.status || ""} ${typeof e.code === "string" ? e.code : ""} ${e.metadata?.error_type || ""} ${e.metadata?.limit_source || ""} ${(Array.isArray(e.details) ? e.details : []).map((d) => d?.reason || "").join(" ")}`;
  const inner = key.provider === "openrouter" && e.metadata?.raw ? parse({ message: String(e.metadata.raw) }) : null;
  const text = String(inner?.error?.message || inner?.message || e.message || (typeof info?.error === "string" && info.error) || err.message || "Something went wrong.");
  const details = Array.isArray(e.details) ? e.details : [];
  const raw = info ? JSON.stringify(info, null, 2) : String(err.message || err);
  const out = (line, fix = "", until = 0) => ({ line, fix, until, raw: raw.slice(0, 20000) });
  const lost = (...args) => ({ ...out(...args), lost: true });
  const busy = (x) => (clouds.includes(key.provider) ? { ...x, lost: true, busy: true } : x);
  const odd = (x) => ({ ...x, odd: true });

  if (err.code === "signin") return out(err.message);
  if (err.app) return { ...out(err.message, err.fix, err.until), ...(err.way && { way: err.way }) };
  if (plan[err.code]) return out(plan[err.code][0], plan[err.code][1], plan[err.code][2] ? Date.now() + plan[err.code][2] : 0);
  if (key.provider === "chatgpt" && status === 401) return out(plan.subscription_sharing_invalid_user[0], plan.subscription_sharing_invalid_user[1]);
  if (key.provider === "chatgpt" && /subscription_sharing|chatpass/.test(String(err.code))) return out(`ChatGPT plan usage refused this request (${err.code}).`, e.param || err.param ? `It doesn't support \`${e.param || err.param}\`.` : "");

  if (err.code === "timeout") return { ...out(`${model} sent nothing for ${err.minutes} minutes, so mun stopped waiting.`, `${who} is running but busy or slow. Send the message again, or pick a smaller model.`), ...(key.provider === "ollama" && { heavy: true }) };
  if (err.code === "endless") return out(`${model}'s reply didn't end, so mun stopped it.`, "Send the message again, or pick another model.");
  const flags = Array.isArray(e.metadata?.reasons) && e.metadata.reasons.length;
  if (err.code === "declined" || flags || barred.test(`${err.code} ${kind}`)) {
    const why = err.code === "declined" ? err.why : flags ? `${text}: ${e.metadata.reasons.join(", ")}` : text;
    return out(`${model} declined this message.${why ? ` ${why}` : ""}`.slice(0, 400), "It can say no again while this stays in the chat. Clear the chat from the agent's ··· menu, or pick another model.");
  }
  if (disk(err)) return out(disk(err));
  const got = err.pulling && getting(text, model, err.away);
  if (got) return out(...got);
  if (key.provider === "ollama") {
    const own = loads(text, model);
    if (own) return { ...out(own[0], own[1]), ...(own[2] && { heavy: true }) };
    if (err.heavy) return { ...out(text), heavy: true };
  }
  if (!status && unsafe.test(`${codes(err)} ${said(err)}`)) return out(`Couldn't make a safe connection to ${who}.`, clouds.includes(key.provider) ? network : "This computer doesn't trust its certificate. On your own network you can use an address with http.");
  const away = () => ({ ...lost(`Couldn't reach ${who}.`, "Check your internet connection, then send the message again."), away: true });
  if (clouds.includes(key.provider) && nowhere.test(codes(err)) && !/\bterminated\b/i.test(said(err))) return away();
  if (/UND_ERR_BODY_TIMEOUT/.test(codes(err))) return lost(`${who} took too long to answer, so mun stopped waiting.`, "Send the message again, or pick a smaller model.");
  if (/UND_ERR_HEADERS_TIMEOUT/.test(codes(err)) || ["APIConnectionTimeoutError", "TimeoutError"].includes(err.name) || /^Request timed out/i.test(err.message)) return out(`${who} took too long to answer, so mun stopped waiting.`, "Send the message again, or pick a smaller model.");
  if (err.code === "dropped") return { ...out(`${who} stopped partway through ${model}'s reply.`, "It may have run out of memory. Close other programs and send the message again, or pick a smaller model."), ...(key.provider === "ollama" && { heavy: true }) };
  if (!status && (/\bterminated\b|other side closed/i.test(said(err)) || /UND_ERR_SOCKET/.test(codes(err)))) return lost(`${who} stopped partway through ${model}'s reply.`, "The connection dropped. Send the message again.");
  const stray = err instanceof TypeError && !err.cause && /[\\/](?:src[\\/]providers|node_modules)[\\/]/.test(err.stack);
  if (!status && (stray || /without sending any chunks|stream ended early|Incomplete JSON|Unexpected token|is not valid JSON|in JSON at position|event JSON|Unexpected end of JSON/i.test(err.message))) return odd((/ended early|any chunks|Incomplete JSON|end of JSON/i.test(err.message) ? lost : out)(`${who} sent a reply mun couldn't read.`, "Send the message again. If it keeps happening, the provider may be having problems."));
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|Connection error|Connection to \S+ failed/i.test(`${err.message} ${err.cause?.code || ""}`)) {
    if (key.provider === "lmstudio") return out(`LM Studio isn't running at ${key.url.replace(/\/v1$/, "")}.`, "Open LM Studio and start its server in the Developer tab, then send the message again.");
    if (key.provider === "custom") return out(`Couldn't reach ${who}.`, "Check that it's running and that its address is right, then send the message again.");
    if (key.provider === "ollama") return out(`Ollama isn't running at ${key.url || "http://localhost:11434"}.`, "Open the Ollama app or run `ollama serve`, then send the message again.");
    return away();
  }
  if (err.web && status < 500 && status !== 401 && status !== 403) return out(`${who} sent back a web page, not a model's answer.`, key.provider === "openrouter" ? "Your network may want you to sign in first. Open any website in your browser, then send the message again." : "Check its address. It usually ends in /v1.");
  if (key.provider === "openrouter" && status === 402 && e.metadata?.limit_source === "openrouter_in_flight_budget") return out(`${who} is waiting for your other requests to finish.`, "", Date.now() + delay(err, details, key.provider));
  if (clouds.includes(key.provider) && status >= 400 && status < 500 && /<!doctype|<html/i.test(text)) return out(`${who} sent back a web page, not a model's answer.`, "A VPN, a firewall or your network can be in the way.");
  // openrouter sends 403 for its own rules and key limits too, and its text says which
  if (key.provider === "openrouter" && status === 403) return out(text.split("\n")[0].slice(0, 300));
  if (spent.test(`${kind} ${e.details?.error_code || ""} ${text}`)) {
    const back = /regain access on (\d{4}-\d\d-\d\d)/.exec(text)?.[1];
    return { ...out(`${who} says this key reached its spend limit.`, `Raise the limit on the provider's site, or use another key.${back ? ` It opens again on ${back}.` : ""}`), way: "credit" };
  }
  if (clouds.includes(key.provider) && [400, 403].includes(status) && !/free tier|billing/i.test(text) && /location is not supported|not (?:available|supported) in your (?:country|region)|unsupported_country|country, region,? or territory/i.test(`${kind} ${text}`)) return out(`${who} doesn't work from where you are.`, "If you use a VPN, turn it off and send the message again. Or pick another provider's model or a local one.");
  if (/FAILED_PRECONDITION/.test(kind)) return out(text.split("\n")[0].slice(0, 300), "Set up billing on the provider's site, or use another key.");
  if (clouds.includes(key.provider) && ((status === 403 && (/SERVICE_DISABLED/.test(kind) || !/not valid|leaked|revoked|disabled/i.test(text))) || (status === 401 && /missing scopes|insufficient permissions/i.test(text)))) {
    return { ...out(`${who} won't let this key do that. ${text.split("\n")[0].slice(0, 300)}`, "Check what the key may do on the provider's site, or use another key."), way: "key" };
  }
  if (key.provider === "ollama" && status === 401 && (info?.signin_url || text === "unauthorized")) return out(`${model} runs on Ollama's servers, and Ollama isn't signed in.`, "Run `ollama signin` in a terminal, then send the message again. Or pick a model that runs on your computer.");
  if (key.provider === "ollama" && status === 403 && /\bcloud\b/i.test(text)) return out(text.split("\n")[0].slice(0, 300), "Turn cloud models on in Ollama's settings, or pick a model that runs on your computer.");
  if (["lmstudio", "custom"].includes(key.provider) && (status === 401 || status === 403)) return out(key.secret ? `${who} didn't accept this API key.` : `${who} needs an API key.`, "Add it again with the right key on the API Keys page, then move the agent to it.");
  if (status === 401 || status === 403 || /authentication|permission_denied|API_KEY_INVALID|api key expired|invalid.api.key|incorrect api key|organization has been disabled/i.test(`${kind} ${text}`)) {
    return { ...out(`${who} didn't accept this API key.`, "Check the key on the API Keys page, or add a new one."), way: "key" };
  }
  if (status === 413 || (status !== 429 && /prompt is too long|context.length|context.size|context window|input token count|maximum context|too many tokens/i.test(`${kind} ${text}`))) {
    if (key.provider === "lmstudio") return out(`This chat is too long for ${model}.`, "Load the model in LM Studio with a longer context, or clear the chat from the agent's ··· menu.");
    if (key.provider === "custom") return out(`This chat is too long for ${model}.`, "If the server is yours, start it with a longer context. Or clear the chat from the agent's ··· menu.");
    return out(`This chat is too long for ${model}.`, "Clear the chat from the agent's ··· menu, or pick a model with a bigger context window.");
  }
  if (key.provider === "lmstudio" && /no models? loaded/i.test(text)) return out("LM Studio has no model loaded.", `Load ${model} in LM Studio, then send the message again.`);
  if (["lmstudio", "custom"].includes(key.provider) && /out of memory/i.test(text)) return out(`${who} ran out of memory for ${model}.`, "Close other programs on that computer, or pick a smaller model.");
  if (key.provider === "lmstudio" && /failed to load model|model unloaded|model has crashed/i.test(text)) return out(`LM Studio couldn't run ${model}.`, "Load it again in LM Studio, or pick a smaller model.");
  if (["lmstudio", "custom"].includes(key.provider) && [404, 405].includes(status) && (!model || !/\bmodel\b/i.test(text))) return out(`${who} has nothing at ${key.url || "its address"}.`, "Add it again on the API Keys page with the right address. It usually ends in /v1.");
  if (status !== 404 && (/model_not_found|not a valid model/i.test(`${kind} ${text}`) || /\bmodels?\b.*(does not exist|not found)/i.test(text))) {
    if (key.provider === "ollama") return out(`Ollama doesn't have ${model}.`, `Run \`ollama pull ${model}\`, or pick another model.`);
    return out(`${who} has no model called ${model}.`, "Edit the agent and pick another model.");
  }
  if (status === 402 || /insufficient_quota|credit_balance|credit balance|credits are depleted/i.test(`${kind} ${text}`) || (/billing/i.test(text) && !/RESOURCE_EXHAUSTED/.test(kind))) {
    return { ...out(`${who} says this key is out of credit.`, "Add credit on the provider's site, or use another key."), way: "credit" };
  }
  if (status === 429 || /rate_limit|RESOURCE_EXHAUSTED/i.test(kind)) {
    // waiting doesn't help with these two
    const most = Number(/\blimit (\d+)/i.exec(text)?.[1]);
    if (/request too large/i.test(text)) return out(`This chat is bigger than ${who} lets your account send to ${model} in a minute${most ? ` (${most.toLocaleString("en-US")} tokens)` : ""}.`, "Clear the chat from the agent's ··· menu, or pick another model.");
    if (/limit: 0\b/.test(text) && /free_tier/i.test(JSON.stringify(e))) return out(`${model} isn't in ${who}'s free tier.`, "Pick another model, or set up billing on the provider's site.");
    const until = Date.now() + delay(err, details, key.provider);
    const v = details.flatMap((d) => d.violations || []).find((x) => x.quotaValue);
    if (v) {
      const free = /free/i.test(`${v.quotaId} ${v.quotaMetric}`);
      const what = /token/i.test(v.quotaMetric) ? "tokens" : "requests";
      const name = v.quotaDimensions?.model || model;
      return out(`${who} ${free ? "free tier " : ""}limit reached: ${Number(v.quotaValue).toLocaleString()} ${what} ${per(v.quotaId)} for ${name}.`.replace("  ", " "), free ? "You can also use a paid key or another model." : "You can also use another model.", until);
    }
    return out(`${who} rate limit reached for ${model}.`, "", until);
  }
  if (key.provider === "openrouter" && status === 404 && /no endpoints/i.test(text)) return out(text.split("\n")[0].slice(0, 300), "Pick another model, or check the privacy settings of your OpenRouter account.");
  if (status === 404 || /not_found/i.test(kind)) {
    if (key.local) return { ...out(`${model} isn't downloaded yet.`, "Download it in Local Models, then send the message again."), way: "local" };
    if (key.provider === "ollama") return out(`Ollama doesn't have ${model}.`, `Run \`ollama pull ${model}\`, or pick another model.`);
    return out(`${who} has no model called ${model}.`, "Edit the agent and pick another model.");
  }
  if (status === 529 || /overloaded/i.test(kind)) return busy(out(`${who} is overloaded right now.`, "Send the message again in a minute."));
  if (status >= 500) return busy(out(`${who} had a server error.`, "Send the message again in a moment."));
  return odd(out(text.split("\n")[0].slice(0, 300)));
}
