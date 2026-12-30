cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.3.0"
  sha256 arm:   "7401e991a668ee4382a34c7431eefee952549409876aa40754925fc202d98904",
         intel: "73bb910c0d0297e73dfca554b810ab3c45d12c8daa8acf9da6d20ec917ef9da4"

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
