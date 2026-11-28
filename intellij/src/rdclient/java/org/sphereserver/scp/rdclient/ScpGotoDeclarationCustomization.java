package org.sphereserver.scp.rdclient;

import com.intellij.openapi.actionSystem.CommonDataKeys;
import com.intellij.openapi.actionSystem.DataContext;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.fileTypes.FileType;
import com.intellij.openapi.vfs.VirtualFile;
import com.jetbrains.rdclient.actions.ActionCallStrategy;
import com.jetbrains.rdclient.actions.base.BackendDelegatingActionCustomization;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

/**
 * CLion Nova and Rider hand "Go to Declaration" to their own backend, which knows nothing
 * about scripts. In a script this keeps the action in the IDE, where the language server can
 * answer it; see ScpGotoDeclarationHandler in the main module. The rd client API used here is
 * internal to the IDE.
 */
public final class ScpGotoDeclarationCustomization extends BackendDelegatingActionCustomization {
    /**
     * Asked in every editor, so it has to be cheap and refuse everything but scripts.
     * The file type cannot tell them apart: all TextMate files share one.
     */
    @Override
    public boolean isAvailable(@NotNull DataContext context, @Nullable FileType fileType) {
        Editor editor = CommonDataKeys.EDITOR.getData(context);
        if (editor == null) {
            return false;
        }
        VirtualFile file = FileDocumentManager.getInstance().getFile(editor.getDocument());
        return file != null && "scp".equalsIgnoreCase(file.getExtension());
    }

    @Override
    public ActionCallStrategy getActionCallStrategy(@NotNull DataContext context, @NotNull String actionId) {
        return ActionCallStrategy.FrontendOnly;
    }
}
