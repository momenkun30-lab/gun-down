// The game's own Firebase Realtime Database (project gun-down-95a00, Belgium), used as one more relay
// for online rooms beside the public ones. Rules: read / write allowed under /gd only.
// Set to null to use the public relays only.
export const FIREBASE_DB_URL: string | null = 'https://gun-down-95a00-default-rtdb.europe-west1.firebasedatabase.app';
