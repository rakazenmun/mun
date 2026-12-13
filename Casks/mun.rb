cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.1.0"
  sha256 arm:   "2d832ca1cfa3403a714f74ad6b60234450f9905a8ad7b201c9d7cabf5eb96133",
         intel: "1591a3553e9abba6eb61fe9561242897dff2e5223f6b2ce894781275cfc61f6b"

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
