export function activate(mun) {
  mun.tools.add({
    name: "current_time",
    description: "Get the current date and time. Pass a time zone like America/New_York to get it there.",
    params: { type: "object", properties: { zone: { type: "string", description: "IANA time zone. Optional." } } },
    run({ zone }) {
      const tz = zone || mun.settings.get("zone") || undefined;
      const now = new Date();
      return `${now.toLocaleString("en-US", { timeZone: tz, dateStyle: "full", timeStyle: "long" })} (${now.toISOString()})`;
    },
  });
}
