const table = `
javascript js mjs cjs jsx
typescript ts mts cts tsx
json json jsonc json5 webmanifest ipynb code-workspace
python py pyi pyw
java java
kotlin kt kts
scala scala sc
groovy groovy gradle
csharp cs csx
fsharp fs fsx
vbnet vb
c c h
cpp cc cpp cxx hpp hh hxx ino
objectivec m mm
swift swift
go go
rust rs
zig zig
ruby rb rake gemspec
php php
perl pl pm
lua lua luau
r r
julia jl
dart dart
elixir ex exs
erlang erl hrl
haskell hs
clojure clj cljs cljc edn
ocaml ml mli
bash sh bash zsh fish
powershell ps1 psm1 psd1
dos bat cmd
sql sql
css css
scss scss
less less
xml html htm xml svg xhtml vue svelte xaml csproj props targets plist
markdown md mdx markdown
yaml yml yaml
ini ini toml cfg conf properties editorconfig
graphql graphql gql
protobuf proto
cmake cmake
nix nix
verilog v sv
vhdl vhd vhdl
latex tex
diff diff patch
handlebars hbs handlebars
twig twig
erb erb
`;
const ends = new Map(table.trim().split("\n").flatMap((l) => {
  const [lang, ...all] = l.split(" ");
  return all.map((e) => [e, lang]);
}));
const whole = new Map([["dockerfile", "dockerfile"], ["containerfile", "dockerfile"], ["makefile", "makefile"], ["gnumakefile", "makefile"], ["cmakelists.txt", "cmake"], ["gemfile", "ruby"], ["rakefile", "ruby"], ["podfile", "ruby"], ["jenkinsfile", "groovy"], [".bashrc", "bash"], [".zshrc", "bash"], [".profile", "bash"], [".gitconfig", "ini"], [".npmrc", "ini"], [".env", "ini"], ["cargo.lock", "ini"], ["poetry.lock", "ini"], ["composer.lock", "json"]]);

export const inside = { xml: ["javascript", "css"], javascript: ["xml", "css", "graphql"], typescript: ["xml", "css", "graphql"], markdown: ["xml", "javascript", "css"], php: ["xml"], handlebars: ["xml"], twig: ["xml"], erb: ["xml", "ruby"], dockerfile: ["bash"], cpp: ["c"] };

export function langOf(file) {
  const name = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"), file.lastIndexOf(":")) + 1).toLowerCase();
  return whole.get(name) || (name.startsWith("dockerfile.") && "dockerfile") || (name.startsWith(".env.") && "ini") || (name.includes(".") && ends.get(name.slice(name.lastIndexOf(".") + 1))) || "";
}
