/** As in the list: two decimals, and a sign for the ratio without end */
const ratioText = (ratio: number): string => (Number.isFinite(ratio) ? ratio.toFixed(2) : '∞');

export default ratioText;
