// lanceur.c : « Chat-IA.exe », l'application Windows. Aucune fenêtre noire : il démarre le moteur
// (serveur.js) en arrière-plan, et le moteur ouvre la fenêtre de Chat IA.
//   Chat-IA.exe               lance l'application
//   Chat-IA.exe --raccourcis  crée les icônes du Bureau et du menu Démarrer
// Compilation : sh outils/lanceur.sh (MinGW).
#define _WIN32_WINNT 0x0601
#define COBJMACROS
#include <windows.h>
#include <initguid.h>
#include <shlobj.h>
#include <knownfolders.h>
#include <shellapi.h>
#include <wchar.h>

#define LONGUEUR 2048
static wchar_t exe[LONGUEUR], racine[LONGUEUR], noeud[LONGUEUR], tampon[LONGUEUR], ligne[LONGUEUR * 2];

static int existe(const wchar_t *f) { DWORD a = GetFileAttributesW(f); return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY); }
static void couper(wchar_t *c) { wchar_t *p = wcsrchr(c, L'\\'); if (p) *p = 0; }
static int dans(wchar_t *sortie, const wchar_t *dossier, const wchar_t *reste) { _snwprintf(sortie, LONGUEUR - 1, L"%ls\\%ls", dossier, reste); return existe(sortie); }
static int dire(const wchar_t *texte, UINT genre) { return MessageBoxW(NULL, texte, L"Chat IA", genre | MB_SETFOREGROUND); }

static int trouver_racine(void) {
  wcscpy(racine, exe);
  couper(racine);
  for (int i = 0; i < 2; i++) { if (dans(tampon, racine, L"serveur.js")) return 1; couper(racine); }
  return 0;
}

static int trouver_node(void) {
  if (dans(noeud, racine, L"node\\node.exe")) return 1;
  if (SearchPathW(NULL, L"node.exe", NULL, LONGUEUR, noeud, NULL)) return 1;
  const wchar_t *lieux[] = { L"ProgramFiles", L"ProgramW6432", L"LOCALAPPDATA" };
  for (int i = 0; i < 3; i++) {
    wchar_t base[LONGUEUR];
    DWORD n = GetEnvironmentVariableW(lieux[i], base, LONGUEUR);
    if (n && n < LONGUEUR && dans(noeud, base, i == 2 ? L"Programs\\nodejs\\node.exe" : L"nodejs\\node.exe")) return 1;
  }
  return 0;
}

static void raccourci(REFKNOWNFOLDERID lieu) {
  PWSTR dossier = NULL;
  IShellLinkW *lien = NULL;
  IPersistFile *fichier = NULL;
  if (FAILED(SHGetKnownFolderPath(lieu, 0, NULL, &dossier))) return;
  _snwprintf(tampon, LONGUEUR - 1, L"%ls\\Chat IA.lnk", dossier);
  CoTaskMemFree(dossier);
  if (FAILED(CoCreateInstance(&CLSID_ShellLink, NULL, CLSCTX_INPROC_SERVER, &IID_IShellLinkW, (void **)&lien))) return;
  IShellLinkW_SetPath(lien, exe);
  IShellLinkW_SetWorkingDirectory(lien, racine);
  IShellLinkW_SetIconLocation(lien, exe, 0);
  IShellLinkW_SetDescription(lien, L"Discuter avec vos personnages");
  if (SUCCEEDED(IShellLinkW_QueryInterface(lien, &IID_IPersistFile, (void **)&fichier))) { IPersistFile_Save(fichier, tampon, TRUE); IPersistFile_Release(fichier); }
  IShellLinkW_Release(lien);
}

int WINAPI wWinMain(HINSTANCE moi, HINSTANCE avant, PWSTR options, int montrer) {
  (void)moi; (void)avant; (void)montrer;
  GetModuleFileNameW(NULL, exe, LONGUEUR);
  if (!trouver_racine()) { dire(L"Chat-IA.exe doit rester dans le dossier de Chat IA.", MB_ICONERROR); return 1; }
  if (wcsstr(options, L"--raccourcis")) {
    if (FAILED(CoInitialize(NULL))) return 1;
    raccourci(&FOLDERID_Desktop);
    raccourci(&FOLDERID_Programs);
    CoUninitialize();
    return 0;
  }
  if (!trouver_node()) {
    if (dire(L"Chat IA a besoin de Node.js, gratuit.\n\nOuvrir la page de téléchargement ? Installez la version « LTS », puis relancez Chat IA.", MB_ICONINFORMATION | MB_OKCANCEL) == IDOK)
      ShellExecuteW(NULL, L"open", L"https://nodejs.org/fr/download", NULL, NULL, SW_SHOWNORMAL);
    return 1;
  }

  // Le moteur écrit ses messages dans data\journal.txt au lieu d'une fenêtre noire.
  dans(tampon, racine, L"data");
  CreateDirectoryW(tampon, NULL);
  dans(tampon, racine, L"data\\journal.txt");
  SECURITY_ATTRIBUTES herite = { sizeof herite, NULL, TRUE };
  HANDLE journal = CreateFileW(tampon, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &herite, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
  HANDLE vide = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &herite, OPEN_EXISTING, 0, NULL);
  STARTUPINFOW demarrage = { .cb = sizeof demarrage, .dwFlags = STARTF_USESTDHANDLES, .hStdInput = vide, .hStdOutput = journal, .hStdError = journal };
  PROCESS_INFORMATION moteur = { 0 };
  SetEnvironmentVariableW(L"CHATIA_APPLI", L"1");
  _snwprintf(ligne, LONGUEUR * 2 - 1, L"\"%ls\" serveur.js", noeud);
  if (!CreateProcessW(noeud, ligne, NULL, NULL, TRUE, CREATE_NO_WINDOW, NULL, racine, &demarrage, &moteur)) { dire(L"Le moteur de Chat IA n'a pas pu démarrer.", MB_ICONERROR); return 1; }
  AllowSetForegroundWindow(ASFW_ANY); // la fenêtre de Chat IA peut passer devant
  DWORD code = 0;
  if (WaitForSingleObject(moteur.hProcess, 5000) == WAIT_OBJECT_0 && GetExitCodeProcess(moteur.hProcess, &code) && code) {
    dire(L"Chat IA n'a pas pu démarrer.\n\nLa raison est écrite dans le fichier data\\journal.txt du dossier de Chat IA.", MB_ICONERROR);
    return 1;
  }
  return 0;
}
