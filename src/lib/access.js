/** 지정 사용자 전용 기능 (닉네임 기준 — 숨김일 뿐 보안 잠금은 아니다) */
const OWNER_NICKNAMES = ['김승민'];
export const isOwner = (user) => OWNER_NICKNAMES.includes(user?.nickname);
