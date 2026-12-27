declare module "*.png" {
  const src: string;
  export default src;
}

declare module "*.webp" {
  const src: string;
  export default src;
}

export {};

/** Studio version from package.json (electron.vite.config `define`). */
declare global {
  const __APP_VERSION__: string | undefined;
}

declare global {
  interface Window {
    silence: {
      rpc: (method: string, params?: unknown) => Promise<unknown>;
      /** Only `mcp.*`: a refusal comes back as a value, with its code and the server's words. */
      rpcResult: (method: string, params?: unknown) => Promise<unknown>;
      /** Hộp chọn thư mục; `from` = workspace đang mở, hộp mở ở thư mục cha của nó. */
      pickFolder: (from?: string) => Promise<string | null>;
      /** Mở http(s) bằng trình duyệt ngoài; main từ chối scheme khác. */
      openExternal: (url: string) => Promise<boolean>;
      /** Ghi PNG vào clipboard hệ thống (main process); main từ chối dữ liệu không phải PNG. */
      copyImage?: (png: Uint8Array) => Promise<boolean>;
      /** Thông báo desktop "cần bạn duyệt" (chỉ hiện khi cửa sổ không ở phía trước). Chỉ gửi lý do, không gửi lệnh. */
      notifyPermission?: (reason: string, opts?: { notify: boolean; flash: boolean }) => Promise<boolean>;
      /** Thông báo "agent xong" khi cửa sổ không ở phía trước. Chỉ gửi tên chat. */
      notifyDone?: (title: string, opts?: { notify: boolean; flash: boolean }) => Promise<boolean>;
      /** Gửi một thông báo mẫu (luôn hiện) từ Settings. */
      notifyTest?: (title: string, body: string) => Promise<boolean>;
      /** Giữ máy không ngủ trong lúc agent chạy (powerSaveBlocker ở main). */
      keepAwake?: (on: boolean) => Promise<boolean>;
      /** Closing the window keeps Studio in the tray (T-007); returns the value main keeps. */
      trayPrefs?: (prefs: { closeToTray: boolean }) => Promise<boolean>;
      /** Start with Windows (T-349): the state Windows has, after changing it when `on` is given; `null` = this Studio cannot. */
      startup?: (on?: boolean) => Promise<{ on: boolean } | null>;
      /** Mở thư mục dữ liệu của lõi trong Explorer (main tự lấy đường dẫn). */
      openDataDir?: () => Promise<boolean>;
      /** Shows a file of the chat's Outputs in Explorer (T-351.2); main asks the core where it is. */
      showOutput?: (sessionId: string, path: string) => Promise<boolean>;
      /** Title bar menus (T-217): commands only main can run. */
      appCommand?: (cmd: "reload" | "devTools" | "quit") => Promise<boolean>;
      onEvent: (cb: (payload: unknown) => void) => () => void;
      /** "Mở trong VS Code" (T-165): main tìm VS Code; đường dẫn phải nằm trong `root`. */
      vscode?: {
        available: () => Promise<boolean>;
        /** The file is on disk inside `root` (T-219). */
        exists: (req: { root: string; path: string }) => Promise<boolean>;
        open: (req: { root: string; path?: string; line?: number }) => Promise<{ ok: boolean; message?: string }>;
      };
      /** Thẻ duyệt cấu hình repo (T-116): main hỏi, thẻ trả lời đúng id một lần. */
      repoReview?: {
        onRequest: (cb: (req: unknown) => void) => () => void;
        answer: (id: string, answer: { choice: "approve" | "ignore" | "cancel"; cancelText?: string }) => Promise<boolean>;
      };
      /** Pane Xem trước: main giữ WebContentsView và tự kiểm lại URL (chỉ loopback). */
      preview?: {
        open: (url: string) => Promise<boolean>;
        nav: (action: "close" | "back" | "forward" | "reload" | "stop" | "devtools") => Promise<boolean>;
        layout: (rect: { x: number; y: number; width: number; height: number } | null, show: boolean) => Promise<boolean>;
        capture: () => Promise<string | null>;
        state: () => Promise<unknown>;
        onState: (cb: (state: unknown) => void) => () => void;
        onKey: (cb: (key: { code: string; ctrl: boolean; shift: boolean; alt: boolean }) => void) => () => void;
      };
      window: {
        minimize: () => Promise<void>;
        maximize: () => Promise<void>;
        close: () => Promise<void>;
      };
    };
  }
}
