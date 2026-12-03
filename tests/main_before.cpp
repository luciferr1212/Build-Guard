#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <unordered_map>
#include <vector>

namespace fs = std::filesystem;

const std::string GUARD_DIR = ".guard";
const std::string BLOBS_PATH = ".guard/blobs.dat";
const std::string COMMITS_DIR = ".guard/commits";

struct Store {
    std::vector<std::string> lines;
    std::unordered_map<uint64_t, std::vector<size_t>> hashToIds;
};

struct Commit {
    int number;
    std::string filePath;
    std::string status;
    std::string name;
    std::vector<size_t> lineIds;
};

// بتحسب هاش FNV-1a 64-bit للسطر عشان نلاقي السطور المتكررة بسرعة، وفي وضع الاختبار بترجع طول السطر
uint64_t hashLine(const std::string& text) {
#ifdef GUARD_WEAK_HASH
    return static_cast<uint64_t>(text.size());
#else
    uint64_t h = 14695981039346656037ULL;
    for (size_t i = 0; i < text.size(); ++i) {
        h ^= static_cast<unsigned char>(text[i]);
        h *= 1099511628211ULL;
    }
    return h;
#endif
}

// بتوحد شكل مسار الملف عشان "./a.cpp" و "a.cpp" يتعاملوا كأنهم نفس الملف
std::string normalizePath(const std::string& rawPath) {
    return fs::path(rawPath).lexically_normal().generic_string();
}

// بترجع مسار ملف الـ commit رقم N جوا فولدر .guard/commits
std::string commitFilePath(int number) {
    return COMMITS_DIR + "/" + std::to_string(number) + ".txt";
}

// بتحول نص لرقم uint64 من غير مسافات أو حروف زيادة عشان نضمن إن الرقم سليم
bool parseUint64(const std::string& text, uint64_t& outValue) {
    if (text.empty()) {
        return false;
    }
    // لازم كل الحروف تكون أرقام من 0 لـ 9 بس، عشان stoull ما تقبلش علامات أو مسافات
    for (size_t i = 0; i < text.size(); ++i) {
        if (text[i] < '0' || text[i] > '9') {
            return false;
        }
    }
    try {
        size_t pos = 0;
        unsigned long long val = std::stoull(text, &pos);
        if (pos != text.size()) {
            return false;
        }
        outValue = static_cast<uint64_t>(val);
        return true;
    } catch (...) {
        return false;
    }
}

// بتحول نص لرقم commit صحيح أكبر من الصفر ومن غير أي حروف زيادة
bool parseCommitNum(const std::string& text, int& outNumber) {
    if (text.empty()) {
        return false;
    }
    for (size_t i = 0; i < text.size(); ++i) {
        if (text[i] < '0' || text[i] > '9') {
            return false;
        }
    }
    try {
        size_t pos = 0;
        int val = std::stoi(text, &pos);
        if (pos != text.size() || val <= 0) {
            return false;
        }
        outNumber = val;
        return true;
    } catch (...) {
        return false;
    }
}

// بتقرا ملف blobs.dat وتفحص كل سطر فيه وتتأكد إن الهاش مظبوط عشان نمنع أي بيانات بايظة
bool loadStore(Store& store) {
    store.lines.clear();
    store.hashToIds.clear();
    if (!fs::exists(BLOBS_PATH)) {
        return true;
    }
    std::ifstream in(BLOBS_PATH);
    if (!in.is_open()) {
        std::cerr << "Error: blobs.dat is corrupted (line 1: cannot open file)\n";
        return false;
    }
    std::string rawLine;
    size_t lineNum = 0;
    while (std::getline(in, rawLine)) {
        lineNum++;
        // أول Tab بس هو اللي بيفصل الهاش عن نص السطر، والباقي ممكن يكون فيه Tabs عادي
        size_t tabPos = rawLine.find('\t');
        if (tabPos == std::string::npos) {
            std::cerr << "Error: blobs.dat is corrupted (line " << lineNum << ": missing tab)\n";
            return false;
        }
        std::string hashPart = rawLine.substr(0, tabPos);
        std::string textPart = rawLine.substr(tabPos + 1);
        uint64_t storedHash = 0;
        if (!parseUint64(hashPart, storedHash)) {
            std::cerr << "Error: blobs.dat is corrupted (line " << lineNum << ": invalid hash)\n";
            return false;
        }
        if (hashLine(textPart) != storedHash) {
            std::cerr << "Error: blobs.dat is corrupted (line " << lineNum << ": hash mismatch)\n";
            return false;
        }
        size_t id = store.lines.size();
        store.lines.push_back(textPart);
        store.hashToIds[storedHash].push_back(id);
    }
    return true;
}

// بتدور على ID بتاع سطر جوا المخزن باستخدام الهاش وبعدين مقارنة النص كامل لمنع التصادمات
bool findLineId(const Store& store, const std::string& text, size_t& outId) {
    uint64_t h = hashLine(text);
    std::unordered_map<uint64_t, std::vector<size_t>>::const_iterator it = store.hashToIds.find(h);
    if (it == store.hashToIds.end()) {
        return false;
    }
    const std::vector<size_t>& candidates = it->second;
    for (size_t i = 0; i < candidates.size(); ++i) {
        size_t id = candidates[i];
        if (store.lines[id] == text) {
            outId = id;
            return true;
        }
    }
    return false;
}

// بترجع ID بتاع السطر لو موجود، ولو مش موجود بتضيفه للمخزن في الذاكرة وتديله ID جديد
size_t getOrAddLineId(Store& store, const std::string& text) {
    size_t existingId = 0;
    if (findLineId(store, text, existingId)) {
        return existingId;
    }
    size_t newId = store.lines.size();
    uint64_t h = hashLine(text);
    store.lines.push_back(text);
    store.hashToIds[h].push_back(newId);
    return newId;
}

// بتزود السطور الجديدة بس في آخر ملف blobs.dat من غير ما تعدل السطور القديمة
bool appendNewBlobs(const Store& store, size_t oldSize) {
    if (oldSize >= store.lines.size()) {
        return true;
    }
    std::error_code ec;
    fs::create_directories(GUARD_DIR, ec);
    if (ec) {
        return false;
    }
    std::ofstream out(BLOBS_PATH, std::ios::app);
    if (!out.is_open()) {
        return false;
    }
    for (size_t i = oldSize; i < store.lines.size(); ++i) {
        uint64_t h = hashLine(store.lines[i]);
        out << h << '\t' << store.lines[i] << '\n';
    }
    out.flush();
    return out.good();
}

// بتحسب أكبر رقم N بحيث كل ملفات الـ commits من 1 لحد N موجودة
int getMaxCommitNumber() {
    int n = 1;
    while (fs::exists(commitFilePath(n))) {
        n++;
    }
    return n - 1;
}

// بتقرا بيانات commit رقم N من ملفه وترجع false لو الملف مش موجود أو مش مقروء
bool loadCommit(int number, Commit& outCommit) {
    std::ifstream in(commitFilePath(number));
    if (!in.is_open()) {
        return false;
    }
    outCommit.number = number;
    outCommit.lineIds.clear();
    if (!std::getline(in, outCommit.filePath)) {
        return false;
    }
    if (!std::getline(in, outCommit.status)) {
        return false;
    }
    if (!std::getline(in, outCommit.name)) {
        return false;
    }
    std::string idStr;
    while (std::getline(in, idStr)) {
        uint64_t val = 0;
        if (!parseUint64(idStr, val)) {
            return false;
        }
        outCommit.lineIds.push_back(static_cast<size_t>(val));
    }
    return true;
}

// بتكتب ملف commit جديد أو بتحدثه على الهارد
bool saveCommit(const Commit& commit) {
    std::error_code ec;
    fs::create_directories(COMMITS_DIR, ec);
    if (ec) {
        return false;
    }
    std::ofstream out(commitFilePath(commit.number));
    if (!out.is_open()) {
        return false;
    }
    out << commit.filePath << '\n';
    out << commit.status << '\n';
    out << commit.name << '\n';
    for (size_t i = 0; i < commit.lineIds.size(); ++i) {
        out << commit.lineIds[i] << '\n';
    }
    out.flush();
    return out.good();
}

// بتدور على أحدث commit لملف معين، وممكن تفلتر على اللي حالته GOOD بس
bool findLatestCommitForFile(const std::string& normPath, bool onlyGood, Commit& outCommit) {
    int maxN = getMaxCommitNumber();
    for (int n = maxN; n >= 1; --n) {
        Commit c;
        if (!loadCommit(n, c)) {
            continue;
        }
        if (c.filePath != normPath) {
            continue;
        }
        if (onlyGood && c.status != "GOOD") {
            continue;
        }
        outCommit = c;
        return true;
    }
    return false;
}

// بتقرا ملف نصي سطر بسطر وتحط السطور في vector
bool readFileLines(const std::string& path, std::vector<std::string>& outLines) {
    outLines.clear();
    std::ifstream in(path);
    if (!in.is_open()) {
        return false;
    }
    std::string line;
    while (std::getline(in, line)) {
        outLines.push_back(line);
    }
    return true;
}

// بتفحص هل الملف .cpp وبيعمل compile بـ g++ من غير أخطاء وترجع GOOD أو BAD أو UNKNOWN
std::string runBuildCheck(const std::string& normPath) {
    if (fs::path(normPath).extension().string() != ".cpp") {
        return "UNKNOWN";
    }
    // لو المسار فيه علامة تنصيص مزدوجة مش بنشغل أي أمر في الـ shell للأمان
    if (normPath.find('"') != std::string::npos) {
        return "UNKNOWN";
    }
#ifdef _WIN32
    const std::string nullRedirect = " >nul 2>&1";
#else
    const std::string nullRedirect = " >/dev/null 2>&1";
#endif
    std::string versionCmd = "g++ --version" + nullRedirect;
    if (std::system(versionCmd.c_str()) != 0) {
        return "UNKNOWN";
    }
    std::string checkCmd = "g++ -fsyntax-only \"" + normPath + "\"" + nullRedirect;
    if (std::system(checkCmd.c_str()) == 0) {
        return "GOOD";
    }
    return "BAD";
}

// بتتأكد إن كل أرقام السطور في الـ commit موجودة فعلا في المخزن قبل ما نستخدمها
bool validateCommitIds(const Commit& commit, const Store& store) {
    for (size_t i = 0; i < commit.lineIds.size(); ++i) {
        if (commit.lineIds[i] >= store.lines.size()) {
            std::cerr << "Error: commit is corrupted (line ID " << commit.lineIds[i] << " not found)\n";
            return false;
        }
    }
    return true;
}

// بتكتب السطور في ملف مؤقت الأول وبعدين تبدله مكان الملف الأصلي عشان الملف ما يبوظش لو حصل خطأ
bool writeFileAtomically(const std::string& targetPath, const std::vector<size_t>& lineIds, const Store& store) {
    std::string tmpPath = targetPath + ".guard_tmp";
    {
        std::ofstream out(tmpPath);
        if (!out.is_open()) {
            return false;
        }
        for (size_t i = 0; i < lineIds.size(); ++i) {
            out << store.lines[lineIds[i]] << '\n';
        }
        out.flush();
        if (!out.good()) {
            out.close();
            std::error_code removeEc;
            fs::remove(tmpPath, removeEc);
            return false;
        }
    }
    // بنحاول نعمل rename الأول، ولو فشل (زي على ويندوز ساعات) بنعمل copy وبعدين نمسح المؤقت
    std::error_code ec;
    fs::rename(tmpPath, targetPath, ec);
    if (ec) {
        std::error_code copyEc;
        fs::copy_file(tmpPath, targetPath, fs::copy_options::overwrite_existing, copyEc);
        std::error_code removeEc;
        fs::remove(tmpPath, removeEc);
        if (copyEc) {
            return false;
        }
    }
    return true;
}

// بتعمل نسخة احتياطية تلقائية قبل الـ rollback لو الملف موجود واتغير عن آخر commit
bool createAutoBackup(const std::string& normPath, int targetNumber, Store& store) {
    if (!fs::exists(normPath)) {
        return true;
    }
    std::vector<std::string> currentLines;
    if (!readFileLines(normPath, currentLines)) {
        return false;
    }
    size_t oldStoreSize = store.lines.size();
    std::vector<size_t> currentIds;
    for (size_t i = 0; i < currentLines.size(); ++i) {
        currentIds.push_back(getOrAddLineId(store, currentLines[i]));
    }
    // لو المحتوى الحالي مطابق لآخر commit لنفس الملف، بنلغي النسخة الاحتياطية بسكات
    Commit latest;
    if (findLatestCommitForFile(normPath, false, latest) && latest.lineIds == currentIds) {
        return true;
    }
    if (!appendNewBlobs(store, oldStoreSize)) {
        return false;
    }
    Commit backup;
    backup.number = getMaxCommitNumber() + 1;
    backup.filePath = normPath;
    backup.status = "UNKNOWN";
    backup.name = "auto-backup before rollback to " + std::to_string(targetNumber);
    backup.lineIds = currentIds;
    if (!saveCommit(backup)) {
        return false;
    }
    std::cout << "Current state saved as commit " << backup.number << "\n";
    return true;
}

// بتنفذ أمر commit: بتحفظ نسخة جديدة من الملف وتفحص هل بيعمل compile
int cmdCommit(const std::string& rawPath, const std::string& name) {
    std::string normPath = normalizePath(rawPath);
    std::vector<std::string> fileLines;
    if (!readFileLines(normPath, fileLines)) {
        std::cerr << "Error: cannot open file '" << normPath << "'\n";
        return 1;
    }
    Store store;
    if (!loadStore(store)) {
        return 1;
    }
    size_t oldStoreSize = store.lines.size();
    std::vector<size_t> lineIds;
    for (size_t i = 0; i < fileLines.size(); ++i) {
        lineIds.push_back(getOrAddLineId(store, fileLines[i]));
    }
    Commit latest;
    if (findLatestCommitForFile(normPath, false, latest) && latest.lineIds == lineIds) {
        std::cout << "No changes since commit " << latest.number << "\n";
        return 0;
    }
    // الترتيب هنا مهم: نكتب السطور الجديدة، بعدين نعمل فحص الكومبايل، بعدين نكتب ملف الـ commit
    if (!appendNewBlobs(store, oldStoreSize)) {
        std::cerr << "Error: cannot write .guard/blobs.dat\n";
        return 1;
    }
    std::string status = runBuildCheck(normPath);
    Commit newCommit;
    newCommit.number = getMaxCommitNumber() + 1;
    newCommit.filePath = normPath;
    newCommit.status = status;
    newCommit.name = name.empty() ? "-" : name;
    newCommit.lineIds = lineIds;
    if (!saveCommit(newCommit)) {
        std::cerr << "Error: cannot write commit file\n";
        return 1;
    }
    std::cout << "Commit " << newCommit.number << " saved [" << newCommit.status << "]\n";
    return 0;
}

// بتحدد الـ commit المطلوب للـ rollback سواء كان --good أو رقم معين وبتتأكد إنه تابع لنفس الملف
bool resolveRollbackTarget(const std::string& normPath, const std::string& targetArg, Commit& outTarget) {
    if (targetArg == "--good") {
        if (!findLatestCommitForFile(normPath, true, outTarget)) {
            std::cerr << "Error: no GOOD commit found for '" << normPath << "'\n";
            return false;
        }
        return true;
    }
    int targetNum = 0;
    if (!parseCommitNum(targetArg, targetNum)) {
        std::cerr << "Error: '" << targetArg << "' is not a valid commit number\n";
        return false;
    }
    if (!loadCommit(targetNum, outTarget)) {
        std::cerr << "Error: commit " << targetNum << " not found\n";
        return false;
    }
    if (outTarget.filePath != normPath) {
        std::cerr << "Error: commit " << targetNum << " belongs to '" << outTarget.filePath
                  << "', not '" << normPath << "'\n";
        return false;
    }
    return true;
}

// بتنفذ أمر rollback: بترجع الملف لنسخة سابقة مع عمل نسخة احتياطية للوضع الحالي الأول
int cmdRollback(const std::string& rawPath, const std::string& targetArg) {
    std::string normPath = normalizePath(rawPath);
    Store store;
    if (!loadStore(store)) {
        return 1;
    }
    if (getMaxCommitNumber() == 0) {
        std::cerr << "Error: no commits yet\n";
        return 1;
    }
    Commit target;
    if (!resolveRollbackTarget(normPath, targetArg, target)) {
        return 1;
    }
    if (!validateCommitIds(target, store)) {
        return 1;
    }
    if (!createAutoBackup(normPath, target.number, store)) {
        std::cerr << "Error: could not save a backup, rollback cancelled\n";
        return 1;
    }
    if (!writeFileAtomically(normPath, target.lineIds, store)) {
        std::cerr << "Error: cannot write file '" << normPath << "'\n";
        return 1;
    }
    std::cout << "Restored '" << normPath << "' to commit " << target.number
              << " [" << target.status << "]\n";
    return 0;
}

// بتنفذ أمر list: بتعرض كل الـ commits أو اللي تابعة لملف معين بس
int cmdList(const std::string& filterFile) {
    bool hasFilter = !filterFile.empty();
    std::string normFilter = hasFilter ? normalizePath(filterFile) : "";
    int maxN = getMaxCommitNumber();
    int printed = 0;
    for (int n = 1; n <= maxN; ++n) {
        Commit c;
        if (!loadCommit(n, c)) {
            continue;
        }
        if (hasFilter && c.filePath != normFilter) {
            continue;
        }
        std::cout << c.number << " | " << c.filePath << " | " << c.status << " | "
                  << c.name << " | " << c.lineIds.size() << " lines\n";
        printed++;
    }
    if (printed == 0) {
        std::cout << "No commits yet\n";
    }
    return 0;
}

// بتنفذ أمر status: بتقارن الملف الحالي بالـ commits السابقة وتقول هل هو مطابق ولا اتغير
int cmdStatus(const std::string& rawPath) {
    std::string normPath = normalizePath(rawPath);
    std::vector<std::string> fileLines;
    if (!readFileLines(normPath, fileLines)) {
        std::cerr << "Error: cannot open file '" << normPath << "'\n";
        return 1;
    }
    Store store;
    if (!loadStore(store)) {
        return 1;
    }
    Commit latest;
    if (!findLatestCommitForFile(normPath, false, latest)) {
        std::cout << "'" << normPath << "' has no commits yet\n";
        return 0;
    }
    std::vector<size_t> currentIds;
    for (size_t i = 0; i < fileLines.size(); ++i) {
        size_t id = 0;
        if (!findLineId(store, fileLines[i], id)) {
            std::cout << "Changed since the last commit (" << latest.number << ")\n";
            return 0;
        }
        currentIds.push_back(id);
    }
    // بندور من الأحدث للأقدم على أي commit لنفس الملف له نفس الـ IDs بالظبط
    int maxN = getMaxCommitNumber();
    for (int n = maxN; n >= 1; --n) {
        Commit c;
        if (loadCommit(n, c) && c.filePath == normPath && c.lineIds == currentIds) {
            std::cout << "Matches commit " << c.number << " [" << c.status << "]\n";
            return 0;
        }
    }
    std::cout << "Changed since the last commit (" << latest.number << ")\n";
    return 0;
}

// بتنفذ أمر pin: بتعدل الاسم في السطر التالت بس لـ commit موجود
int cmdPin(const std::string& numArg, const std::string& newName) {
    int number = 0;
    if (!parseCommitNum(numArg, number)) {
        std::cerr << "Error: '" << numArg << "' is not a valid commit number\n";
        return 1;
    }
    Commit c;
    if (!loadCommit(number, c)) {
        std::cerr << "Error: commit " << number << " not found\n";
        return 1;
    }
    c.name = newName;
    if (!saveCommit(c)) {
        std::cerr << "Error: cannot write commit file\n";
        return 1;
    }
    std::cout << "Commit " << number << " is now named '" << newName << "'\n";
    return 0;
}

// بتنفذ أمر show: بتطبع محتوى الـ commit زي ما كان في الملف من غير أي عناوين زيادة
int cmdShow(const std::string& numArg) {
    Store store;
    if (!loadStore(store)) {
        return 1;
    }
    int number = 0;
    if (!parseCommitNum(numArg, number)) {
        std::cerr << "Error: '" << numArg << "' is not a valid commit number\n";
        return 1;
    }
    Commit c;
    if (!loadCommit(number, c)) {
        std::cerr << "Error: commit " << number << " not found\n";
        return 1;
    }
    if (!validateCommitIds(c, store)) {
        return 1;
    }
    for (size_t i = 0; i < c.lineIds.size(); ++i) {
        std::cout << store.lines[c.lineIds[i]] << '\n';
    }
    return 0;
}

// بتنفذ أمر stats: بتحسب وتطبع إحصائيات عدد الـ commits والسطور ونسبة التوفير في المساحة
int cmdStats() {
    Store store;
    if (!loadStore(store)) {
        return 1;
    }
    int maxN = getMaxCommitNumber();
    size_t commitCount = 0;
    size_t totalReferenced = 0;
    for (int n = 1; n <= maxN; ++n) {
        Commit c;
        if (loadCommit(n, c)) {
            commitCount++;
            totalReferenced += c.lineIds.size();
        }
    }
    size_t uniqueStored = store.lines.size();
    double savedPercent = 0.0;
    if (totalReferenced > 0) {
        double diff = static_cast<double>(totalReferenced) - static_cast<double>(uniqueStored);
        savedPercent = (diff / static_cast<double>(totalReferenced)) * 100.0;
    }
    std::cout << "Commits: " << commitCount << "\n";
    std::cout << "Total lines referenced: " << totalReferenced << "\n";
    std::cout << "Unique lines stored: " << uniqueStored << "\n";
    std::cout.setf(std::ios::fixed);
    std::cout.precision(1);
    std::cout << "Space saved: " << savedPercent << "%\n";
    return 0;
}

// بتطبع طريقة استخدام البرنامج لما المستخدم يدخل أوامر غلط أو ناقصة
int printUsage() {
    std::cout << "guard commit <file> [name] | guard rollback <file> <N|--good> | "
              << "guard list [file] | guard status <file> | guard pin <N> <name> | "
              << "guard show <N> | guard stats\n";
    return 1;
}

// نقطة البداية: بتقرا الأوامر من سطر الأوامر وتنادي الدالة المناسبة لكل أمر
int main(int argc, char* argv[]) {
    if (argc < 2) {
        return printUsage();
    }
    std::string cmd = argv[1];
    if (cmd == "commit" && (argc == 3 || argc == 4)) {
        std::string name = (argc == 4) ? argv[3] : "-";
        return cmdCommit(argv[2], name);
    }
    if (cmd == "rollback" && argc == 4) {
        return cmdRollback(argv[2], argv[3]);
    }
    if (cmd == "list" && (argc == 2 || argc == 3)) {
        std::string filter = (argc == 3) ? argv[2] : "";
        return cmdList(filter);
    }
    if (cmd == "status" && argc == 3) {
        return cmdStatus(argv[2]);
    }
    if (cmd == "pin" && argc == 4) {
        return cmdPin(argv[2], argv[3]);
    }
    if (cmd == "show" && argc == 3) {
        return cmdShow(argv[2]);
    }
    if (cmd == "stats" && argc == 2) {
        return cmdStats();
    }
    return printUsage();
}
