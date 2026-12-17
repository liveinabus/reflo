export const mapStyleUrl = process.env.EXPO_PUBLIC_MAP_STYLE_URL?.trim()
  || 'https://tiles.openfreemap.org/styles/liberty';
export const emptyMapStyle = {
  version: 8 as const,
  sources: {},
  layers: [{ id: 'background', type: 'background' as const, paint: { 'background-color': '#dce5dc' } }],
};
