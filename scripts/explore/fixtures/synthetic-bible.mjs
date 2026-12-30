// Invented verse text for the synthetic Explore content: Genesis 1:1-12 in two made-up "versions" (no Bible text).
// The tests pass it to the builder and the section rules as the Bible provider.
const KJV = [
  'Mira the keeper filled the oil jars at the river Lune',
  'Tomas the baker carried bread to the bridge at Ashford',
  'Bring the oil jars here now',
  'Perrin the singer walked up Gull Hill with a lamp',
  'Ola the sailor tied the boat at Tarn Harbor and waited there while the tide rose under the bridge lights',
  'Mira lit the first lantern on the river path',
  'Tomas lit the second lantern at the bridge',
  'Perrin sang while the lanterns burned on Gull Hill',
  'Ola raised the sails at Tarn Harbor and the boat slipped away from the pier toward the open water at dawn',
  'Mira poured seven jars of oil into the lamps',
  'The baker and the singer rested beside the Lune',
  'Everyone gathered on Gull Hill at the end of the night',
];
const BSB = [
  'Mira the keeper filled the jars of oil at the river Lune',
  'Tomas the baker took bread to the bridge at Ashford',
  'Bring the jars of oil here at once',
  'Perrin the singer climbed Gull Hill with a lamp',
  'Ola the sailor moored the boat at Tarn Harbor and waited there while the tide rose under the bridge lights',
  'Mira lit the first lantern along the river path',
  'Tomas lit the second lantern by the bridge',
  'Perrin sang as the lanterns burned on Gull Hill',
  'Ola hoisted the sails at Tarn Harbor and the boat slipped away from the pier toward the open water at dawn',
  'Mira poured seven jars of oil into the lamps',
  'The baker and the singer sat down beside the Lune',
  'All gathered on Gull Hill at the close of the night',
];
export const TEXT = {
  KJV: Object.fromEntries(KJV.map((t, i) => [1001001 + i, t])),
  BSB: Object.fromEntries(BSB.map((t, i) => [1001001 + i, t])),
};
export const BIBLES = ['KJV', 'BSB'];
export const versesOf = (abbr, from, to) => Object.entries(TEXT[abbr] ?? {}).filter(([id]) => +id >= from && +id <= to).map(([id, text]) => ({ id: +id, text }));
export const verseText = (abbr, id) => TEXT[abbr]?.[id];
