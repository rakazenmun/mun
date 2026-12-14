export function activate(mun) {
  const saved = () => mun.store.get("themes") || [];

  mun.routes.add("GET", "state", () => ({ themes: saved(), active: mun.store.get("active") || null }));

  mun.routes.add("POST", "use", (b) => {
    mun.store.set("active", b.theme || null);
    return {};
  });

  mun.routes.add("POST", "save", (b) => {
    mun.store.set("themes", [...saved().filter((t) => t.name !== b.theme.name), b.theme]);
    return { themes: saved() };
  });

  mun.routes.add("POST", "remove", (b) => {
    mun.store.set("themes", saved().filter((t) => t.name !== b.name));
    return { themes: saved() };
  });
}
