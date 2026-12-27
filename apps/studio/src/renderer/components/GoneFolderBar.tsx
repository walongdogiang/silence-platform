import { FolderX } from "lucide-react";
import { useT } from "../i18n";

/** Above the message box of a chat whose project folder is not on the disk (T-372.3): it can be read, nothing goes out. */
export function GoneFolderBar(props: { path: string; onCheck: () => void }) {
  const t = useT();
  return (
    <div className="quota-bar" role="status">
      <FolderX size={14} aria-hidden />
      <span className="quota-bar-text">
        {t("folder.gone", { path: props.path })}. {t("folder.readOnly")}
      </span>
      <span className="quota-bar-actions">
        <button type="button" className="ghost" onClick={props.onCheck}>
          {t("folder.check")}
        </button>
      </span>
    </div>
  );
}
