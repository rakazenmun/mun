cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.2.0"
  sha256 arm:   "ae9971c80fab6f8ee27f73ac08973231eb2b7176b8ff5b3cdf1c52c9719cacce",
         intel: "a9956d690b979874ab75332f6b90e9fd17b166843844246b7be566b2391908f1"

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
