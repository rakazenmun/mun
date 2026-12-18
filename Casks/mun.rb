cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.2.2"
  sha256 arm:   "5c2fe4dacb58489eb1ebd4b5716548bfc092d4560770195c3a9aad7bdf414a8e",
         intel: "2163f9f2934be9b3000ae5fdecc3abefb4cb48c76c21598dc0b5c23923226f10"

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
