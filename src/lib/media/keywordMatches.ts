// Which of a key's keywords an item names, and where. Pure.

/** Keywords found only in an item's images or video speech, not in its text, in their own order. */
export const onlyInImages = (inText: string[], inImages: string[]) => {
  const text = new Set(inText);
  return inImages.filter((keyword) => !text.has(keyword));
};
