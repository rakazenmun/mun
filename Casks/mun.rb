cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.2.5"
  sha256 arm:   "6a2cb7122f3cc544421864afaf87ff7c2657249ff56a9a1d6721ead1b6216e20",
         intel: "4a6c7309ac7d01cec30d62421a2e55fab4aa291b91dbc5ad01549fe3d1b00806"

  url "https://github.com/rakazenmun/mun/releases/download/v#{version}/mun-#{version}-mac-#{arch}.dmg"
  name "mun"
  desc "Run AI agents in walled folders and watch them think"
  homepage "https://github.com/rakazenmun/mun"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "mun.app"

  zap trash: [
    "~/.mun",
    "~/Library/Application Support/mun",
  ]
end
