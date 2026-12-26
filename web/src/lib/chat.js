// Small rules for the chat screen, kept out of the component so they can be tested.

// Is the reader at the bottom of the list (within 40px)? Then new messages scroll into view. Otherwise they are
// reading older ones and the list must not move.
export const nearBottom = ({ scrollHeight, scrollTop, clientHeight }, within = 40) => scrollHeight - scrollTop - clientHeight < within;

// Messages the reader has not seen: newer than the last one they were looking at. Ids only ever increase.
export const unseenCount = (messages, seenId) => messages.reduce((n, m) => (m.id > seenId ? n + 1 : n), 0);

// "2 new messages", "1 new message".
export const unseenText = (n) => `${n} new message${n === 1 ? '' : 's'}`;

export const MAX_MESSAGE = 280;
// The counter appears only when the fan is getting near the limit.
export const COUNTER_FROM = 240;
export const showCounter = (length) => length >= COUNTER_FROM;
