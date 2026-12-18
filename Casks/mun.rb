cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.2.1"
  sha256 arm:   "52df6b84db09f61fa2b019cfbb258e6838e91997fd09a9032609c3a204b8e69e",
         intel: "501d63c21395f2d95310ab12b369a1bb532a4953b573f04eccf76789910b76e4"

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
