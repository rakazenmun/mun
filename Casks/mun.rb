cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.5.1"
  sha256 arm:   "f7e76834d82c558b283a972c819a87453a845c74dfcaa3503d2bdbaaf30c227d",
         intel: "de664503e29261afd8322f90d2352853848186c71ab578c6cc47811b0f1ebfe3"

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
