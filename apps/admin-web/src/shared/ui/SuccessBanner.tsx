export function SuccessBanner({
  message,
  onClose,
}: {
  message: string;
  onClose?: () => void;
}) {
  return (
    <div className="success-banner">
      <span>{message}</span>
      {onClose ? (
        <button type="button" onClick={onClose}>
          关闭
        </button>
      ) : null}
    </div>
  );
}
