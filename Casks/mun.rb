cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.5.0"
  sha256 arm:   "e631fd28a61829a27b4d73dad43b0046f6a8b771017f00674f8b2db72bde74cf",
         intel: "699aa97246e8fe1a802fe3330776c62099993c671cd76e6ae2c6b48d4b9f02fb"

  url "https://github.com/rakazenmun/mun/releases/download/v#{version}/mun-#{version}-mac-#{arch}.dmg"
  name "mun"
  desc "Run AI agents in walled folders and watch them think"
  homepage "https://github.com/rakazenmun/mun"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "mun.app"
  binary "#{appdir}/mun.app/Contents/Resources/bin/mun"

  zap trash: [
    "~/.mun",
    "~/Library/Application Support/mun",
  ]
end
