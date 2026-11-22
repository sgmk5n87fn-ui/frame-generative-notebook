export const samplePictures = [
  ['interior', 'photo-1600210492486-724fe5c67fb0'],
  ['perfume', 'photo-1541643600914-78b084683601'],
  ['botanical', 'photo-1497250681960-ef046c08a56e'],
  ['architecture', 'photo-1511818966892-d7d671e672a2'],
  ['portrait', 'photo-1534528741775-53994a69daeb'],
  ['ocean', 'photo-1518837695005-2083093ee35b'],
  ['abstract', 'photo-1550859492-d5da9d8e45f3'],
  ['chair', 'photo-1567538096630-e0c55bd6374c'],
];

export function initialLibrary() {
  const now = Date.now();
  const collections = [
    { id: 'collection-product', name: 'プロダクト・物撮り', color: 'sand' },
    { id: 'collection-space', name: '空間と建築', color: 'sage' },
    { id: 'collection-portrait', name: '人物・ポートレート', color: 'lavender' },
  ];
  const definitions = [
    { title: '午後の光が差し込むリビング', image: 'interior', model: 'モデル未設定', collectionId: 'collection-space', tags: ['インテリア', '自然光'], favorite: true, status: 'keep', prompt: 'A quiet, sunlit living room with warm neutral tones, soft linen textures and carefully chosen furniture. Afternoon light enters from the left, creating gentle shadows. Architectural interior photography, natural materials, restrained styling, realistic proportions. No people, no text.', observation: '比較では、光の方向や素材の指定を変えるとどうなるか記録してみる。' },
    { title: '余白を生かしたフレグランス', image: 'perfume', model: 'モデル未設定', collectionId: 'collection-product', tags: ['プロダクト', 'ミニマル'], favorite: false, status: 'unreviewed', prompt: 'Editorial product photograph of a perfume bottle. Minimal composition with generous negative space, soft directional studio lighting, subtle contact shadow, refined glass reflections. Keep the bottle as the visual focus. No added typography.', observation: '' },
    { title: 'グリーンのある静かな日常', image: 'botanical', model: 'モデル未設定', collectionId: '', tags: ['植物', '自然光'], favorite: true, status: 'keep', prompt: 'A botanical still life with rich green leaves and a clean, understated background. Gentle window light, subtle organic texture, calm atmosphere, editorial photography. Preserve natural leaf shapes and small imperfections.', observation: '「葉の形」「背景」「光」の3点に分けて指示を試すためのサンプル。' },
    { title: '建築の線と、空の余白', image: 'architecture', model: 'モデル未設定', collectionId: 'collection-space', tags: ['建築', '構図'], favorite: false, status: 'unreviewed', prompt: 'Architectural photograph emphasizing clean geometric lines and open sky. A low camera angle, precise perspective, strong but simple framing. Natural daylight, realistic materials, carefully balanced negative space.', observation: '' },
    { title: '柔らかな光のポートレート', image: 'portrait', model: 'モデル未設定', collectionId: 'collection-portrait', tags: ['人物', '自然光'], favorite: false, status: 'retry', prompt: 'Natural editorial portrait, soft diffused daylight, relaxed expression, realistic skin texture and subtle depth of field. Quiet composition, gentle color grading. Avoid heavy retouching; preserve human details.', observation: '比較したい観点を「肌の質感」「光」「背景の分離」などに分けてメモする。' },
    { title: '波のかたちを観察する', image: 'ocean', model: 'モデル未設定', collectionId: '', tags: ['風景', 'テクスチャ'], favorite: false, status: 'unreviewed', prompt: 'Ocean waves with natural foam patterns and a subtle blue-green palette. Capture the rhythm and texture of the water in a simple, immersive composition. Realistic light and fluid motion, no text or objects.', observation: '' },
    { title: '色と光のアブストラクト', image: 'abstract', model: 'モデル未設定', collectionId: '', tags: ['抽象', '色彩'], favorite: true, status: 'keep', prompt: 'An abstract study of color and light. Flowing forms, luminous gradients, organic transitions, a tactile atmosphere. Keep the composition focused and visually balanced. No recognizable objects or typography.', observation: 'パレットを固定し、形状の指定だけを変える比較に使う。' },
    { title: '椅子を主役にした一枚', image: 'chair', model: 'モデル未設定', collectionId: 'collection-product', tags: ['プロダクト', 'ミニマル'], favorite: false, status: 'unreviewed', prompt: 'A design chair as the sole subject of an editorial product photograph. Show the complete silhouette, believable proportions, soft studio lighting and a gentle grounding shadow. A restrained background with generous space.', observation: '' },
  ];
  const entries = definitions.map((definition, index) => {
    const picture = samplePictures.find(([name]) => name === definition.image);
    return {
      ...definition, id: `sample-${definition.image}`, sourceKind: 'sample',
      sourceUrl: `https://images.unsplash.com/${picture[1]}`,
      images: [{ id: `sample-${definition.image}`, url: `/samples/${definition.image}.jpg`, originalName: `${definition.image}.jpg`, mime: 'image/jpeg', size: 0, width: 900, height: 1000 }],
      references: [], conditions: '', parentId: '',
      createdAt: new Date(now - index * 86400000).toISOString(),
      updatedAt: new Date(now - index * 86400000).toISOString(), deletedAt: null,
    };
  });
  return {
    schemaVersion: 1, entries, characters: [], collections,
    notes: [{
      id: 'sample-note', title: '比較する観点を、先に決めておく',
      content: '光の方向、構図、素材感など、何を見比べたいかを一つ決めてから試す。変更した指示と結果をセットで残し、複数の作例で確かめてから自分の知見にする。\n\nこれは使い方を示すサンプルメモです。関連画像は表示確認用の写真で、生成結果ではありません。',
      status: 'hypothesis', tags: ['比較', '記録のコツ'], relatedIds: ['sample-interior', 'sample-perfume'],
      model: '', createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), isSample: true,
    }],
    settings: { samplesHidden: false },
  };
}
