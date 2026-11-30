import { useEffect } from "react";
import { useMessages } from "../../context/MessagesContext";

// How many mounted components watch each post, per socket, so one unmounting doesn't stop
// live updates for another showing the same post.
const watchers = new WeakMap();

/**
 * Joins the live room of a post while mounted (logged-in users only: the socket is null for
 * guests). Watching again after a reconnect, because the server forgets rooms on disconnect.
 */
export default function usePostWatch(postId) {
  const { socket, connected } = useMessages();
  useEffect(() => {
    if (!socket || !connected || !postId) return undefined;
    let counts = watchers.get(socket);
    if (!counts) {
      counts = new Map();
      watchers.set(socket, counts);
    }
    counts.set(postId, (counts.get(postId) || 0) + 1);
    socket.emit("post:watch", { postIds: [postId] });
    return () => {
      const left = (counts.get(postId) || 1) - 1;
      if (left > 0) {
        counts.set(postId, left);
        return;
      }
      counts.delete(postId);
      // Not while offline: socket.io would queue it and send it after the next "watch"
      if (socket.connected) socket.emit("post:unwatch", { postIds: [postId] });
    };
  }, [socket, connected, postId]);
}
