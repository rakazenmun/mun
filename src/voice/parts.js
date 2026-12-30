import os from "node:os";

const npm = "https://registry.npmjs.org";
const V = "2.0.4";
const engines = {
  "darwin-arm64": [10822267, "s4NckU2HXB+cdWVELMnSGcTEzPUXB4lHGipESIuCWnUdsLWE68YmGuxczykgaWqci5uHFp2Szd19YRcjsSAv4Q=="],
  "darwin-x64": [12045255, "5xy7EAeHETMxumpvH9XVNCu6ObK9SuSdqgYUoU73Ov3POAh7VM0axUGjPrfenRrdfkoomcs2jaTg48NvHama1Q=="],
  "linux-arm64": [14753238, "iou2bxfwlEhQ+mx5D44dBL3RtpkZGdPmpFUrNEy2wORZRVJHZKSI4o+GyafWw/IkCpRF9eCGGZtFM0K1Nx6eMA=="],
  "linux-x64": [11957555, "jN2ZD8zg7WNLJtE9+qBytyQ6okyppEEfnjOZYE2dRQL1fLlfCwpA94y2W1RoF99dI6KxYHanvWILIqs0jsRSBQ=="],
  "win32-arm64": [8901508, "kYLuNMj2Gl+smZhqwrxeVa1t+TyM4Q/flcQ05aAWgt9xZp82augzRZCOozrROZ+Ez/z4teI1d92KmNp5tB/lww=="],
  "win32-x64": [9321134, "Lf1A2KpglbuiGpGDZYmZmsCmo52VzpKJD/3UU2ZGbva1vx2SdrOy6regSTJEJ5+qLS+eyJTYZ6O78gwWNFPR3g=="],
};

const words = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8";

export function partsFor(platform = process.platform, arch = os.arch()) {
  const e = engines[`${platform}-${arch}`];
  if (!e) return null;
  const name = `sherpa-onnx-${platform.replace("win32", "win")}-${arch}`;
  return [
    { id: "engine", dir: `engine-${V}`, inside: "package", url: `${npm}/${name}/-/${name}-${V}.tgz`, size: e[0], full: 45e6, sum: `sha512-${e[1]}` },
    { id: "model", dir: "parakeet-v2", inside: words, url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${words}.tar.bz2`, size: 482423982, full: 661e6, sum: "sha256-MhOOV2tPB0FVuzxR86fCQsdBlItfzixuZwz79DzNR3U=" },
  ];
}
