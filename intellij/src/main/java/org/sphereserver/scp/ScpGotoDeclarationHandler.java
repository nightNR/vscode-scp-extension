package org.sphereserver.scp;

import com.intellij.codeInsight.navigation.actions.GotoDeclarationHandler;
import com.intellij.openapi.actionSystem.IdeActions;
import com.intellij.openapi.actionSystem.ex.ActionContextElement;
import com.intellij.openapi.actionSystem.ex.ActionUtil;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.fileEditor.OpenFileDescriptor;
import com.intellij.openapi.project.DumbAware;
import com.intellij.openapi.util.TextRange;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.platform.lsp.api.LspServer;
import com.intellij.platform.lsp.api.LspServerManager;
import com.intellij.platform.lsp.api.LspServerState;
import com.intellij.psi.PsiElement;
import com.intellij.psi.PsiFile;
import com.intellij.psi.PsiManager;
import com.intellij.psi.impl.FakePsiElement;
import org.eclipse.lsp4j.DefinitionParams;
import org.eclipse.lsp4j.Location;
import org.eclipse.lsp4j.LocationLink;
import org.eclipse.lsp4j.Position;
import org.eclipse.lsp4j.jsonrpc.messages.Either;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.util.ArrayList;
import java.util.List;

/**
 * Asks the language server for a definition when the LSP client of the IDE does not.
 * <p>
 * That client answers only while the running action is "GotoDeclaration". CLion Nova runs the
 * shortcut and the click through a combined action of its own, which has no such id, so the client
 * stays silent and the IDE reports that it cannot find a declaration. In every other case this
 * handler returns nothing and leaves the request to the client.
 */
public final class ScpGotoDeclarationHandler implements GotoDeclarationHandler, DumbAware {
    private static final int TIMEOUT_MS = 2000;

    @Override
    public PsiElement @Nullable [] getGotoDeclarationTargets(@Nullable PsiElement source, int offset, Editor editor) {
        // Waiting for the server would freeze the interface on the event dispatch thread.
        if (source == null || ApplicationManager.getApplication().isDispatchThread()) {
            return null;
        }
        Document document = editor.getDocument();
        VirtualFile file = FileDocumentManager.getInstance().getFile(document);
        if (file == null || !ScpFiles.isScript(file) || !isIgnoredByLspClient()) {
            return null;
        }
        int line = document.getLineNumber(offset);
        Position position = new Position(line, offset - document.getLineStartOffset(line));

        List<PsiElement> targets = new ArrayList<>();
        for (LspServer server : LspServerManager.getInstance(source.getProject())
                .getServersForProvider(ScpLspServerSupportProvider.class)) {
            if (server.getState() != LspServerState.Running) {
                continue;
            }
            DefinitionParams params = new DefinitionParams(server.getDocumentIdentifier(file), position);
            Either<List<? extends Location>, List<? extends LocationLink>> answer = server.sendRequestSync(
                    TIMEOUT_MS, languageServer -> languageServer.getTextDocumentService().definition(params));
            if (answer == null) {
                continue;
            }
            if (answer.isLeft()) {
                for (Location location : answer.getLeft()) {
                    addTarget(targets, source, server, location.getUri(), location.getRange().getStart(),
                            location.getRange().getEnd());
                }
            } else {
                for (LocationLink link : answer.getRight()) {
                    addTarget(targets, source, server, link.getTargetUri(), link.getTargetSelectionRange().getStart(),
                            link.getTargetSelectionRange().getEnd());
                }
            }
        }
        return targets.isEmpty() ? null : targets.toArray(PsiElement.EMPTY_ARRAY);
    }

    /**
     * True inside an action other than the two the client answers in, "GotoDeclaration" and
     * "GotoTypeDeclaration". Outside any action, as while the mouse hovers with Ctrl held, the client
     * does answer, and it also underlines the right word.
     */
    private static boolean isIgnoredByLspClient() {
        ActionContextElement action = ActionUtil.getActionThreadContext();
        return action != null
                && !IdeActions.ACTION_GOTO_DECLARATION.equals(action.getActionId())
                && !IdeActions.ACTION_GOTO_TYPE_DECLARATION.equals(action.getActionId());
    }

    private static void addTarget(List<PsiElement> targets, PsiElement source, LspServer server, String uri,
                                  Position start, Position end) {
        VirtualFile file = server.getDescriptor().findFileByUri(uri);
        if (file == null) {
            return;
        }
        PsiFile psiFile = PsiManager.getInstance(source.getProject()).findFile(file);
        Document document = FileDocumentManager.getInstance().getDocument(file);
        if (psiFile == null || document == null) {
            return;
        }
        int from = offsetOf(document, start);
        int to = offsetOf(document, end);
        if (from >= 0 && to >= from) {
            targets.add(new Target(psiFile, new TextRange(from, to), document.getText(new TextRange(from, to)),
                    file.getName() + ":" + (start.getLine() + 1)));
        }
    }

    /** The offset of a position, or -1 when the document has no such line. */
    private static int offsetOf(Document document, Position position) {
        if (position.getLine() >= document.getLineCount()) {
            return -1;
        }
        return Math.min(document.getLineStartOffset(position.getLine()) + position.getCharacter(),
                document.getLineEndOffset(position.getLine()));
    }

    /** A place in a script. A script is a single PSI element, so no real element marks a definition. */
    private static final class Target extends FakePsiElement {
        private final PsiFile file;
        private final TextRange range;
        private final String name;
        private final String location;

        private Target(PsiFile file, TextRange range, String name, String location) {
            this.file = file;
            this.range = range;
            this.name = name;
            this.location = location;
        }

        @Override
        public @NotNull PsiElement getParent() {
            return file;
        }

        @Override
        public PsiFile getContainingFile() {
            return file;
        }

        @Override
        public boolean isValid() {
            return file.isValid();
        }

        @Override
        public int getTextOffset() {
            return range.getStartOffset();
        }

        @Override
        public TextRange getTextRange() {
            return range;
        }

        @Override
        public String getName() {
            return name;
        }

        @Override
        public String getLocationString() {
            return location;
        }

        @Override
        public boolean canNavigate() {
            return file.isValid();
        }

        @Override
        public boolean canNavigateToSource() {
            return canNavigate();
        }

        @Override
        public void navigate(boolean requestFocus) {
            new OpenFileDescriptor(file.getProject(), file.getVirtualFile(), range.getStartOffset())
                    .navigate(requestFocus);
        }
    }
}
