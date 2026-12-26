const key = localStorage.getItem("mun-key");
if (key && !new URLSearchParams(location.search).has("k")) location.replace(`/?k=${key}${location.hash}`);
