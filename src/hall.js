import { VISIBLE_HALL_CAPACITY, PINNED_DONORS, HALL_ROTATION_MS, NEWCOMER_SPOTLIGHT_MS, NEWCOMER_GUEST_SLOTS } from '../public/js/experience.js';

// Top four contributors stay in front; everyone else takes a rotating display slot.
// Display capacity limits the DOM, never the session membership.
//
// A viewer who just arrived must see themselves walk in, so for a short
// spotlight window they hold a fixed, prominent guest seat (nearest guest row,
// next to the aisle) whatever page the rotation is on. They are flagged
// `fresh` so the overlay can play the welcome walk-in for them.
export function hallView(leaders, participants, now = 0, startedAt = 0) {
  const donors = leaders.slice(0, PINNED_DONORS).map((user, i) => ({ ...user, kind: 'contributor', rank: i + 1, pinned: true }));
  const donorIds = new Set(donors.map(user => user.id));
  const roster = new Map(Object.values(participants || {}).map(user => [user.id,{...user,coins:0,gifts:0,kind:'participant'}]));
  leaders.forEach((user,i)=>roster.set(user.id,{...roster.get(user.id),...user,kind:'contributor',rank:i+1}));
  const guests = [...roster.values()]
    .filter(user => !donorIds.has(user.id))
    .sort((a,b)=>(a.joinedOrder??a.attainedOrder??0)-(b.joinedOrder??b.attainedOrder??0)||a.id.localeCompare(b.id));
  const isFresh = user => Number.isFinite(user.joinedAt) && now >= user.joinedAt && now - user.joinedAt < NEWCOMER_SPOTLIGHT_MS;
  const newcomers = guests.filter(isFresh).sort((a,b)=>a.joinedAt-b.joinedAt).slice(-NEWCOMER_GUEST_SLOTS.length);
  const newcomerIds = new Set(newcomers.map(user => user.id));
  const regulars = guests.filter(user => !newcomerIds.has(user.id));
  // Paging ignores newcomers so a new arrival never reshuffles everyone else:
  // regulars keep their seats and a newcomer only borrows one fixed seat.
  const capacity=VISIBLE_HALL_CAPACITY-PINNED_DONORS,pages=Math.max(1,Math.ceil(regulars.length/capacity));
  const page=Math.floor(Math.max(0,now-startedAt)/HALL_ROTATION_MS)%pages;
  // Trang cuối không bị vắng: khi đông hơn sức chứa, trang cuối lấy vòng lại
  // người ở trang đầu để lúc nào phố cũng kín ghế.
  const wrap=regulars.length>capacity;
  const guestSeats=Array.from({length:capacity},(_,i)=>(wrap?regulars[(page*capacity+i)%regulars.length]:regulars[page*capacity+i])||null);
  newcomers.forEach((user,i)=>{ guestSeats[NEWCOMER_GUEST_SLOTS[i]]={...user,fresh:true}; });
  const visible=guestSeats.filter(Boolean);
  while (guestSeats.length && !guestSeats[guestSeats.length-1]) guestSeats.pop();
  return {seats:[...Array.from({length:PINNED_DONORS},(_,i)=>donors[i]||null),...guestSeats],totalParticipants:roster.size,rotationPage:page+1,rotationPages:pages,offscreenParticipants:guests.length-visible.length};
}
export const hallSeats=(leaders,participants,now=0,startedAt=0)=>hallView(leaders,participants,now,startedAt).seats;
