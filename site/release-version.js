// Keep the updater's monotonically increasing SemVer separate from the public
// 0.5 release/revision notation (build 20 => release 2.0, shown as 0.5.2).
export function releaseLabel(version) {
  const match=/^0\.5\.(\d+)$/.exec(String(version));
  if(!match || Number(match[1])<10)return String(version);
  const patch=Number(match[1]),release=Math.floor(patch/10),revision=patch%10;
  return `0.5.${release}${revision?`.${revision}`:''}`;
}
