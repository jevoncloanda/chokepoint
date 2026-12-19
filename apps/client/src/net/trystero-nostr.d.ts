declare module 'trystero/nostr' {
  import type { BaseRoomConfig, RelayConfig, Room, TurnConfig } from 'trystero';

  export const selfId: string;
  export function joinRoom(
    config: BaseRoomConfig & RelayConfig & TurnConfig,
    roomId: string,
    onJoinError?: (details: {
      error: string;
      appId: string;
      roomId: string;
      peerId: string;
    }) => void
  ): Room;
}
