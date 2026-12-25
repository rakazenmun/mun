cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.2.4"
  sha256 arm:   "f600c1837cbc7699ac5240e797aef508d3f42b764c45ab55f64f7417c306d253",
         intel: "6f187f9780839397adb4d22adc3bb9205040bfc4ff3caf1b60f3ec738d4ecc76"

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
