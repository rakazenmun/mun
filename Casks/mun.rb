cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.2.7"
  sha256 arm:   "dc0c99ce0fa143747e722560eac3a25f5ee0283e70a838eb62f16b9dda12b79d",
         intel: "f2adc58f1679dd66ccdf3f8b22b70ca4130eb523307eaf6f4bca8622d86d67c1"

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
