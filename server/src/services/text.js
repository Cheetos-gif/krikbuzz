// "1 wicket", "2 wickets".
export const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
