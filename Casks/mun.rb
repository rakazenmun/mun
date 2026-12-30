cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.4.0"
  sha256 arm:   "1e9e8d1e9f5f18db01cb4585eadb17c8178814c35d69850c1e9d9efc50892697",
         intel: "d88b68a1fa97d432271a61e9f69ee7d5165b94e69df81a375d0b5caa5a3484af"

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
