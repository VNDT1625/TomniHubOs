

interface PetConfirmAPI {
  onConfirmationAdd: (callback: (data: any) => void) => void;
  onConfirmationUpdate: (callback: (data: any) => void) => void;
  onConfirmationRemove: (callback: (data: any) => void) => void;
  onThemeChange: (callback: (theme: string) => void) => void;
  respond: (data: { conversation_id: string; msg_id: string; call_id: string; data: any }) => void;
  dragStart: () => void;
  dragEnd: () => void;
}

interface Window {
  petGame?: {
    command: (action: 'pin' | 'minimize' | 'hide' | 'ready' | 'open-notice' | 'dismiss-notice') => void;
        online?: (operation: string, input: Record<string,unknown>) => Promise<unknown>;
    onState: (cb: (data: unknown) => void) => void;
    };
  petConfirmAPI: PetConfirmAPI;
}
