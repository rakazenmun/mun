export function lines(each, most, over) {
  let held = [];
  let size = 0;
  return (d) => {
    let at = 0;
    for (let end; (end = d.indexOf("\n", at)) >= 0; at = end + 1) {
      const text = held.join("") + d.slice(at, end);
      held = [];
      size = 0;
      each(text);
    }
    const rest = d.slice(at);
    if (rest) held.push(rest);
    size += rest.length;
    if (size > most) {
      held = [];
      over();
    }
  };
}
