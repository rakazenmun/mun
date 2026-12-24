cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.2.3"
  sha256 arm:   "3273796183f4a36b7edae8703a289a97ecf632bd29f4aaa35e6328743b3ced96",
         intel: "8d3ab54ed58067c2cf6795dc93a4b5f7b0c331f5fcbb611d7a108b0c27557b9c"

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
