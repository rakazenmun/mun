// a pasted key in the model box used to become the model's name and showed in full on the page
export const looksKey = (text) => /^["']?(sk-[\w-]{12,}|AIza[\w-]{30,}|AQ\.[\w-]{30,}|(gsk_|xai-|csk-|hf_|r8_|fw_|nvapi-|pplx-)[\w-]{16,})["']?$/.test(String(text || "").trim());
