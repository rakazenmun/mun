await new Promise((r) => setTimeout(r, Number(process.env.DELAY) || 0));
await import("./echo-mcp.js");
