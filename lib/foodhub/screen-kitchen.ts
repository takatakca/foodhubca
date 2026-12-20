// Safety checks for automatic screen capture only. The reference list is a veto on
// inconsistent routes. It never supplies a destination or writes a store mapping.
import { createHash } from 'node:crypto';
import optionA from '../../data/actual/option-a-live-apply-payload.template.json';
import type { PlatformScreen } from './screens';
import type { ChannelStore } from './types';

const idKey = (id: string) => id.trim().toLowerCase();
const register = (store: ChannelStore) => store.cloverMerchantId?.trim().toUpperCase() || '';
const reserved = new Set(['YJ4W50YPJQSQ1', 'RNVTBYMCKXEJ1']);
// Keep provider IDs and merchant labels out of source. These fingerprints only
// veto mismatches. Destinations must still come from the current inventory.
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const references = new Map<string, { locationCode: string; brand: string; label: string }>([
  ['5d3ee973c800a6eb21764e75e5b8c205be375fa5d084be8b7bd25da3c25894c1', { locationCode: 'SAINT_LEONARD', brand: 'eaefb648579653b899ebd00c2df5c0dde83ef4ac27c7eb5a1254ee8ed6d8afc2', label: 'fb7f27a18dea0ee7343bec7aca5c3d3d53303847a7260f81a7cfbeb6fd30c4bc' }],
  ['e76f12a848f781d6689090e5d0bf5192bde7c971e6c59aa81e23af9d450de2cf', { locationCode: 'SAINT_LEONARD', brand: 'c023029a4c7570af15b939218bb27ab7791e8741c9ad9f75c15480c500b60263', label: '43ed5c34ea352da7506abe0908b2fa50d7e67f752838aded04c1e070df337868' }],
  ['29bb44d313d9f16399111a6542227c60bfa2eeaf14b63971021c92ead4f12339', { locationCode: 'SAINT_LEONARD', brand: '5ede179fd7e593e62dba102b597d00571500452fd1fef16aa1715d592ba73511', label: '3aa758e230259f4171956d8d1a6f804c3bb3008359566d7869d12e6668e0b29e' }],
  ['06d70df672295cb92a7f830690d80c78162bd60627340b5067e86b58d9be7e00', { locationCode: 'SAINT_LEONARD', brand: '2b24527d8cf5562c72ce17ca60197e18d8594b9a3b8ee956efdc6262b4b79720', label: 'ebbe6937b9bb12274d41a31d4ed31af01a14949177446693824209467a8c8e2a' }],
  ['ae579116d3a75ce4c87149d5b049f67e1ada15bbdd7e698975ceed8dc7892514', { locationCode: 'SAINT_LEONARD', brand: '02a0eb146f20a799506105594a3534e2d3caef68e6e8619256178223571047fe', label: '21c6bf89d60c3088848f315748716793aefbc7bd439348013538cd0feac0f903' }],
  ['0d195ba8b0ce6bd862486b90a30631542bc93efd4fc3201f01b5a0e089cc64a7', { locationCode: 'SAINT_LEONARD', brand: '5ca6414b0b7c94503d79c3e66397222d0d27fc52ffe76d608b56a9f76c5b02b5', label: 'd6b909836c842aef8b66126de2a2872db73d4e36915bf55bb42153405d54e106' }],
  ['9790630fe164709b9cb587af89eff0ac6397f811575002bf01a1f6cf581ac1df', { locationCode: 'SAINT_LEONARD', brand: '8c9adb4230e6f9314583bcc647353a3beb0eae3e1f90badc98269068a7b77ae2', label: '780f53229fcdf9083f887e49a5245590e6299749b531266940594cce7851d5ab' }],
  ['c0f54f819dbd1ccf795860561f2bc32a1b675d048f657c0eba75a6e10e61ecb1', { locationCode: 'NDG_MAIN', brand: '003d1ae305b138230f1d8bd3464a6d2a516c27b2cca3c0d9a4d24a43efe8afda', label: 'c6ad5f772469ff77837305bf79aa5fd30568b2455e2282245112178578be1df6' }],
  ['508b90562e6b072ba3e6969631753e29ac24eb64bed0876dc9e3d3bd303d9e5e', { locationCode: 'NDG_MAIN', brand: '5729107a518fbd03b05e805363d5e7bf9c2236a20d0a9303dee485dbc3c84d0b', label: 'f5a25515280393eab23b85290ddc244c2b0cf84d480e0b7d4f8ddc6092d58a20' }],
  ['09a802f053a59f00573fc84032a852027bddd524d942f8055d11c6a8376e4875', { locationCode: 'NDG_MAIN', brand: 'b615daa959c4f5bd9b32a60071ce21462b9fbc9e5dd0ddcf77efec6befcde4d4', label: 'b42729220eb303c0691a0885a7c622617b8ddb6a81d80d62eed2e8c9d3c473d9' }],
  ['e310df8640535d47a8c9fef6c94743c6fae78204fd64382e9dde9985029c21ca', { locationCode: 'NDG_MAIN', brand: '519de12a67a80730bc6e17f460d9b542f809ed810c5d4b3c90277a0494d9616e', label: '6e85d5e077444f08d549f1b4b26f91a2cc24213e7a657b090a467838ef1dd589' }],
  ['abd67691c8d32e7897e47d32c00dde55b6b79a7b18ceb7a6ef739454417185df', { locationCode: 'NDG_MAIN', brand: '0c36a1b591149d45d151759e518b69f8cfca8c71084f19d85a330fa2b225399a', label: 'ccc9c7de2ed22ee17e6da685e1d5550da3a36c2423f74b2a2878c7f463ffa9a4' }],
  ['d445b7cbf13fbe4d34f1f8618ea6b0741f303feab0813e79a7a11c60ae549279', { locationCode: 'NDG_MAIN', brand: 'cd812ac27f7d0ef0952dc4ec999176f73ff9d45a8c97f6c25987906119ff1eef', label: '3f74835be77a6b01c60abdee6e924db31041ff26b59588fa0d3241f99bba5696' }],
  ['45138e5d7a9f830a04db44cf2669217c06aa151065ae5955c2ea07128a61f2ed', { locationCode: 'NDG_MAIN', brand: '8065a93027c87caad6451b3b605ef0d9421e54749acda422d64d0a8f307deb84', label: '29660f91ed675072dffe7b98f989a764b580b5f87ce52e158b22cdf52fc07470' }],
  ['21162e4992ebb17a49b93f039df2c441e8643d95212a8c47785162492a0ba6a2', { locationCode: 'NDG_MAIN', brand: 'fc98caccbccffeeb97c5b2d6ee6c6f652977452de5352eb51a0d774fb06827d3', label: '89187c65b03715b5725093d4f1ab96be718fd84c5ec187d199b311abbdc7777e' }],
  ['0bb742c1277e9b9eb4c5bddcc5854cd9f9d113f14897d8092fff9adb92aebe74', { locationCode: 'NDG_MAIN', brand: 'e477aa6f748d39ca7ded036c5581ac0340fec1dc45fef9744b35587384343be3', label: '1636428debbe2ba769558f088b10df8b989bb229b0554123383a3acfc3bd47c4' }],
]);
const fixtures = new Map(optionA.mappings.map(row => [idKey(row.channelStoreId), row] as const));
const kitchens = new Set([...references.values()].map(row => row.locationCode));
const fixture = (key: string) => process.env.NODE_ENV === 'test' ? fixtures.get(key) : undefined;
const knownId = (key: string) => references.has(digest(key)) || !!fixture(key);

export function optionARoute(store: ChannelStore) {
  if (store.channel !== 'uber_eats') return undefined;
  const key = idKey(store.channelStoreId);
  const row = references.get(digest(key));
  if (!row) return fixture(key);
  // Keep a known but inconsistent row visible to the kitchen-wide conflict check.
  const valid = digest(key + '|brand|' + store.brandName) === row.brand;
  return { locationCode: row.locationCode, brandName: valid ? store.brandName : null };
}

export function matchesOptionALabel(store: ChannelStore, folded: string, fold: (s: string) => string) {
  if (!folded) return false;
  if (fold(store.brandName) === folded) return true;
  const key = idKey(store.channelStoreId);
  const row = references.get(digest(key));
  if (row) return digest(key + '|label|' + folded) === row.label;
  const test = fixture(key);
  return !!test && fold(test.platformStoreName) === folded;
}

/** Use the same inventory read for selection and register comparison. Re-evaluated before dispatch. */
export function blockedScreenKitchen(screen: PlatformScreen, selected: ChannelStore[], inventory: ChannelStore[]) {
  if (screen.platform !== 'ubereats') return false;
  const ids = new Set(screen.storeIds ?? []);
  const applies = kitchens.has(screen.locationCode) || selected.some(optionARoute)
    || [...ids].some(id => knownId(idKey(id)));
  if (!applies) return false;
  // Manual entry permits an empty list to mean the entire kitchen. Automatic routing here
  // needs every assigned ID accounted for, including absent or newly moved stores.
  if (!ids.size || ids.size !== selected.length || !kitchens.has(screen.locationCode)) return true;
  const merchant = register(selected[0]);
  if (!merchant || reserved.has(merchant)) return true;
  for (const store of selected) {
    const expected = optionARoute(store);
    if (!expected || expected.locationCode !== screen.locationCode || store.locationCode !== screen.locationCode
      || expected.brandName !== store.brandName || !ids.has(store.channelStoreId) || register(store) !== merchant) return true;
    ids.delete(store.channelStoreId);
  }
  if (ids.size) return true;
  // Detect a duplicate provider ID, a split kitchen, or a register reused by another kitchen,
  // even if the conflicting row belongs to another screen.
  const seen = new Set<string>();
  for (const store of inventory) {
    const key = register(store);
    if (key && key === merchant && store.locationCode !== screen.locationCode) return true;
    if (key && store.locationCode === screen.locationCode && key !== merchant) return true;
    const expected = optionARoute(store);
    if (!expected) continue;
    if (store.locationCode === screen.locationCode && expected.locationCode !== screen.locationCode) return true;
    if (expected.locationCode !== screen.locationCode) continue;
    const id = idKey(store.channelStoreId);
    if (seen.has(id) || store.locationCode !== expected.locationCode || store.brandName !== expected.brandName || key !== merchant) return true;
    seen.add(id);
  }
  return false;
}
