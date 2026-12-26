cask "mun" do
  arch arm: "arm64", intel: "x64"

  version "0.2.6"
  sha256 arm:   "490f1ff9d1d4ae901e832f84885246fc43f85ff453cf83125bc151018129504f",
         intel: "6fb19d2c4615d5bc60cf7cdd7525aa8f935d48deeb041bf33416103947154fa3"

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
