/*
 * Build-Guard — Content-Addressable, Build-Aware Version Control Engine (C++17)
 * Author: [Muhammad Hani Helal] (@luciferr1212)
 * Repository: https://github.com/luciferr1212/Build-Guard
 * License: See LICENSE file in repository
 */









#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <system_error>
#include <unordered_map>
#include <vector>
#ifdef _WIN32
#include <cstdio>
#include <fcntl.h>
#include <io.h>
#endif

namespace fs = std::filesystem;

const std::string GUARD_DIR = ".guard";
const std::string BLOBS_PATH = ".guard/blobs.dat";
const std::string COMMITS_DIR = ".guard/commits";

struct Store {
    std::vector<std::string> lines;
    std::unordered_map<uint64_t, std::vector<size_t>> hashToIds;
};

struct Commit {
    int number = 0;
    std::string filePath;
    std::string status;
    std::string name;
    bool finalNewline = false;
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

// بتتأكد إن النص مفيهوش سطر جديد (\n أو \r) عشان ما يبوظش فورمات ملفات الـ commit
bool hasLineBreak(const std::string& text) {
    return text.find('\n') != std::string::npos || text.find('\r') != std::string::npos;
}

// بتوحد شكل مسار الملف بالنسبة للفولدر الحالي عشان أي طريقة كتابة لنفس الملف ترجع نفس الاسم
std::string normalizePath(const std::string& rawPath) {
    std::error_code ec1;
    fs::path absPath = fs::absolute(fs::path(rawPath), ec1);
    fs::path normAbs = ec1 ? fs::path(rawPath).lexically_normal() : absPath.lexically_normal();
    std::error_code ec2;
    fs::path cwd = fs::current_path(ec2);
    fs::path result = normAbs;
    if (!ec2) {
        fs::path rel = normAbs.lexically_relative(cwd.lexically_normal());
        if (!rel.empty()) {
            result = rel;
        }
    }
    return result.generic_string();
}

// بترجع مفتاح مقارنة وتخزين للمسار (على ويندوز بتحول A-Z بس لـ a-z عشان حالة الحروف متفرقش)
std::string pathKey(const std::string& normalizedPath) {
    std::string key = normalizedPath;
#ifdef _WIN32
    for (size_t i = 0; i < key.size(); ++i) {
        if (key[i] >= 'A' && key[i] <= 'Z') {
            key[i] = static_cast<char>(key[i] - 'A' + 'a');
        }
    }
#endif
    return key;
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

// بتقرا ملف blobs.dat بوضع binary وتفحص كل سطر فيه وتتأكد إن الهاش مظبوط عشان نمنع أي بيانات بايظة
bool loadStore(Store& store) {
    store.lines.clear();
    store.hashToIds.clear();
    std::error_code ec;
    if (!fs::exists(BLOBS_PATH, ec) || ec) {
        return true;
    }
    std::ifstream in(BLOBS_PATH, std::ios::binary);
    if (!in.is_open()) {
        std::cerr << "Error: cannot open .guard/blobs.dat\n";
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

// بتزود السطور الجديدة بس في آخر ملف blobs.dat بوضع binary من غير ما تعدل السطور القديمة
bool appendNewBlobs(const Store& store, size_t oldSize) {
    if (oldSize >= store.lines.size()) {
        return true;
    }
    std::error_code ec;
    fs::create_directories(GUARD_DIR, ec);
    if (ec) {
        return false;
    }
    std::ofstream out(BLOBS_PATH, std::ios::binary | std::ios::app);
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

// بتلف على فولدر الـ commits وترجع أكبر رقم لملف اسمه <digits>.txt بالظبط أو 0 لو مفيش
int getMaxCommitNumber() {
    std::error_code ec;
    fs::directory_iterator it(COMMITS_DIR, ec);
    if (ec) {
        return 0;
    }
    int maxN = 0;
    fs::directory_iterator end;
    for (; it != end; it.increment(ec)) {
        if (ec) {
            break;
        }
        std::string fname = it->path().filename().string();
        if (fname.size() <= 4 || fname.substr(fname.size() - 4) != ".txt") {
            continue;
        }
        int num = 0;
        if (parseCommitNum(fname.substr(0, fname.size() - 4), num) && num > maxN) {
            maxN = num;
        }
    }
    return maxN;
}

// بتقرا وتفحص ملف commit رقم N بوضع binary وترجع: 0 مش موجود، 1 سليم، 2 بايظ
int loadCommitChecked(int number, Commit& outCommit) {
    std::string path = commitFilePath(number);
    std::error_code ec;
    if (!fs::exists(path, ec) || ec) {
        return 0;
    }
    std::ifstream in(path, std::ios::binary);
    if (!in.is_open()) {
        return 2;
    }
    outCommit.number = number;
    outCommit.lineIds.clear();
    std::string flagStr;
    if (!std::getline(in, outCommit.filePath) || outCommit.filePath.empty()) {
        return 2;
    }
    if (!std::getline(in, outCommit.status)) {
        return 2;
    }
    if (outCommit.status != "GOOD" && outCommit.status != "BAD" && outCommit.status != "UNKNOWN") {
        return 2;
    }
    if (!std::getline(in, outCommit.name) || !std::getline(in, flagStr)) {
        return 2;
    }
    if (flagStr != "0" && flagStr != "1") {
        return 2;
    }
    outCommit.finalNewline = (flagStr == "1");
    std::string idStr;
    while (std::getline(in, idStr)) {
        uint64_t val = 0;
        if (!parseUint64(idStr, val)) {
            return 2;
        }
        outCommit.lineIds.push_back(static_cast<size_t>(val));
    }
    if (in.bad() || (outCommit.finalNewline && outCommit.lineIds.empty())) {
        return 2;
    }
    return 1;
}

// بتقرا بيانات commit رقم N وترجع true بس لو موجود وسليم
bool loadCommit(int number, Commit& outCommit) {
    return loadCommitChecked(number, outCommit) == 1;
}

// بتكتب ملف commit بوضع binary جوا ملف مؤقت الأول وبعدين تبدله مكانه بأمان
bool saveCommit(const Commit& commit) {
    std::error_code ec;
    fs::create_directories(COMMITS_DIR, ec);
    if (ec) {
        return false;
    }
    std::string targetPath = commitFilePath(commit.number);
    std::string tmpPath = targetPath + ".guard_tmp";
    {
        std::ofstream out(tmpPath, std::ios::binary);
        if (!out.is_open()) {
            return false;
        }
        out << commit.filePath << '\n';
        out << commit.status << '\n';
        out << commit.name << '\n';
        out << (commit.finalNewline ? "1" : "0") << '\n';
        for (size_t i = 0; i < commit.lineIds.size(); ++i) {
            out << commit.lineIds[i] << '\n';
        }
        out.flush();
        if (!out.good()) {
            out.close();
            std::error_code removeEc;
            fs::remove(tmpPath, removeEc);
            return false;
        }
    }
    // بنبدل الملف المؤقت مكان النهائي، ولو rename فشل بنعمل copy ونمسح المؤقت
    std::error_code renEc;
    fs::rename(tmpPath, targetPath, renEc);
    if (renEc) {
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

// بتدور على أحدث commit لملف معين، وممكن تفلتر على اللي حالته GOOD بس
bool findLatestCommitForFile(const std::string& normPath, bool onlyGood, Commit& outCommit) {
    std::string targetKey = pathKey(normPath);
    int maxN = getMaxCommitNumber();
    for (int n = maxN; n >= 1; --n) {
        Commit c;
        if (!loadCommit(n, c)) {
            continue;
        }
        if (c.filePath != targetKey) {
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

// بتشوف لو فيه أي commit سليم سابق لنفس الملف له نفس السطور ونفس حالة السطر الأخير
bool hasMatchingCommitForFile(const std::string& normPath, const std::vector<size_t>& lineIds, bool finalNewline) {
    std::string targetKey = pathKey(normPath);
    int maxN = getMaxCommitNumber();
    for (int n = maxN; n >= 1; --n) {
        Commit c;
        if (!loadCommit(n, c)) {
            continue;
        }
        if (c.filePath == targetKey && c.lineIds == lineIds && c.finalNewline == finalNewline) {
            return true;
        }
    }
    return false;
}

// بتقرا ملف عادي بوضع binary وتقسمه على '\n' بس وتحفظ هل آخره سطر جديد ولا لأ
bool readFileLines(const std::string& path, std::vector<std::string>& outLines, bool& outFinalNewline) {
    outLines.clear();
    outFinalNewline = false;
    std::error_code ec;
    if (!fs::is_regular_file(path, ec) || ec) {
        return false;
    }
    std::ifstream in(path, std::ios::binary);
    if (!in.is_open()) {
        return false;
    }
    std::string content;
    char buf[4096];
    while (in.read(buf, sizeof(buf)) || in.gcount() > 0) {
        content.append(buf, static_cast<size_t>(in.gcount()));
    }
    if (in.bad()) {
        return false;
    }
    if (content.empty()) {
        return true;
    }
    // بنحتفظ بالـ '\r' جوا السطر زي ما هو عشان نرجع نفس البايتات بالظبط وقت الـ rollback
    outFinalNewline = (content[content.size() - 1] == '\n');
    size_t start = 0;
    while (start < content.size()) {
        size_t nl = content.find('\n', start);
        if (nl == std::string::npos) {
            outLines.push_back(content.substr(start));
            break;
        }
        outLines.push_back(content.substr(start, nl - start));
        start = nl + 1;
    }
    return true;
}

// بتتأكد إن امتداد الملف هو .cpp بغض النظر عن حالة الحروف الإنجليزي
bool isCppExtension(const std::string& normPath) {
    std::string ext = fs::path(normPath).extension().string();
    if (ext.size() != 4) {
        return false;
    }
    for (size_t i = 0; i < ext.size(); ++i) {
        if (ext[i] >= 'A' && ext[i] <= 'Z') {
            ext[i] = static_cast<char>(ext[i] - 'A' + 'a');
        }
    }
    return ext == ".cpp";
}

// بتتأكد إن مسار الملف آمن يتبعت للـ shell ومفيهوش حروف خطيرة أو أوله شرطة
bool isSafeBuildPath(const std::string& normPath) {
    if (normPath.empty() || normPath[0] == '-') {
        return false;
    }
    for (size_t i = 0; i < normPath.size(); ++i) {
        unsigned char ch = static_cast<unsigned char>(normPath[i]);
        bool ok = (ch >= 0x80) ||
                  (ch >= 'a' && ch <= 'z') ||
                  (ch >= 'A' && ch <= 'Z') ||
                  (ch >= '0' && ch <= '9') ||
                  ch == ' ' || ch == '.' || ch == '_' ||
                  ch == '-' || ch == '/' || ch == ':';
        if (!ok) {
            return false;
        }
    }
    return true;
}

// بتفحص هل الملف .cpp ومساره آمن وبيعمل compile بـ g++ من غير أخطاء وترجع GOOD أو BAD أو UNKNOWN
std::string runBuildCheck(const std::string& normPath) {
    if (!isCppExtension(normPath) || !isSafeBuildPath(normPath)) {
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
    int result = std::system(checkCmd.c_str());
    if (result == -1) {
        return "UNKNOWN";
    }
    if (result == 0) {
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

// بتنسخ صلاحيات الملف الأصلي لو موجود للملف المؤقت عشان الملف ما يخسرش صلاحياته بعد الـ rollback
bool copyPermissionsFromExistingFile(const std::string& fromPath, const std::string& toPath) {
    std::error_code ec;
    if (!fs::exists(fromPath, ec)) {
        return !ec;
    }
    fs::file_status st = fs::status(fromPath, ec);
    if (ec) {
        return false;
    }
    fs::perms p = st.permissions();
    fs::permissions(toPath, p, ec);
    return !ec;
}

// بتكتب السطور بوضع binary في ملف مؤقت الأول وبعدين تبدله مكان الملف الأصلي بأمان
bool writeFileAtomically(const std::string& targetPath, const Commit& target, const Store& store) {
    fs::path parent = fs::path(targetPath).parent_path();
    if (!parent.empty()) {
        std::error_code dirEc;
        fs::create_directories(parent, dirEc);
        if (dirEc) {
            return false;
        }
    }
    std::string tmpPath = targetPath + ".guard_tmp";
    {
        std::ofstream out(tmpPath, std::ios::binary);
        if (!out.is_open()) {
            return false;
        }
        for (size_t i = 0; i < target.lineIds.size(); ++i) {
            out << store.lines[target.lineIds[i]];
            if (i + 1 < target.lineIds.size() || target.finalNewline) {
                out << '\n';
            }
        }
        out.flush();
        if (!out.good()) {
            out.close();
            std::error_code removeEc;
            fs::remove(tmpPath, removeEc);
            return false;
        }
    }
    // بننسخ صلاحيات الملف الأصلي للملف المؤقت قبل التبديل، ولو فشلت بنطبع تحذير ونكمل عادي
    if (!copyPermissionsFromExistingFile(targetPath, tmpPath)) {
        std::cerr << "Warning: could not preserve the permissions of '" << targetPath << "'\n";
    }
    // بنحاول نعمل rename الأول، ولو فشل بنعمل copy وبعدين نمسح المؤقت
    std::error_code ec;
    fs::rename(tmpPath, targetPath, ec);
    if (ec) {
        std::error_code copyEc;
        fs::copy_file(tmpPath, targetPath, fs::copy_options::overwrite_existing, copyEc);
        // الملف المؤقت ممكن يكون قراءة-فقط (ورث صلاحيات الأصلي)، فبنخليه قابل للكتابة عشان نقدر نمسحه
        std::error_code writableEc;
        fs::permissions(tmpPath, fs::perms::owner_write, fs::perm_options::add, writableEc);
        std::error_code removeEc;
        fs::remove(tmpPath, removeEc);
        if (copyEc) {
            return false;
        }
    }
    return true;
}

// بتعمل نسخة احتياطية تلقائية قبل الـ rollback لو الملف موجود ومش مطابق لأي commit سابق
bool createAutoBackup(const std::string& normPath, int targetNumber, Store& store) {
    std::error_code ec;
    if (!fs::exists(normPath, ec)) {
        return true;
    }
    std::vector<std::string> currentLines;
    bool finalNewline = false;
    if (!readFileLines(normPath, currentLines, finalNewline)) {
        return false;
    }
    size_t oldStoreSize = store.lines.size();
    std::vector<size_t> currentIds;
    for (size_t i = 0; i < currentLines.size(); ++i) {
        currentIds.push_back(getOrAddLineId(store, currentLines[i]));
    }
    // لو المحتوى الحالي مطابق لأي commit سابق لنفس الملف، مش بنعمل نسخة مكررة
    if (hasMatchingCommitForFile(normPath, currentIds, finalNewline)) {
        return true;
    }
    if (!appendNewBlobs(store, oldStoreSize)) {
        return false;
    }
    Commit backup;
    backup.number = getMaxCommitNumber() + 1;
    backup.filePath = pathKey(normPath);
    backup.status = "UNKNOWN";
    backup.name = "auto-backup before rollback to " + std::to_string(targetNumber);
    backup.finalNewline = finalNewline;
    backup.lineIds = currentIds;
    if (!saveCommit(backup)) {
        return false;
    }
    std::cout << "Current state saved as commit " << backup.number << "\n";
    return true;
}

// بتنفذ أمر commit: بتحفظ نسخة جديدة من الملف وتفحص هل بيعمل compile
int cmdCommit(const std::string& rawPath, const std::string& name) {
    if (hasLineBreak(rawPath)) {
        std::cerr << "Error: file path must not contain line breaks\n";
        return 1;
    }
    if (hasLineBreak(name)) {
        std::cerr << "Error: commit name must not contain line breaks\n";
        return 1;
    }
    std::string normPath = normalizePath(rawPath);
    std::vector<std::string> fileLines;
    bool finalNewline = false;
    if (!readFileLines(normPath, fileLines, finalNewline)) {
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
    if (findLatestCommitForFile(normPath, false, latest) &&
        latest.lineIds == lineIds && latest.finalNewline == finalNewline) {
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
    newCommit.filePath = pathKey(normPath);
    newCommit.status = status;
    newCommit.name = name.empty() ? "-" : name;
    newCommit.finalNewline = finalNewline;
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
    int loadStatus = loadCommitChecked(targetNum, outTarget);
    if (loadStatus == 0) {
        std::cerr << "Error: commit " << targetNum << " not found\n";
        return false;
    }
    if (loadStatus == 2) {
        std::cerr << "Error: commit " << targetNum << " is corrupted\n";
        return false;
    }
    if (outTarget.filePath != pathKey(normPath)) {
        std::cerr << "Error: commit " << targetNum << " belongs to '" << outTarget.filePath
                  << "', not '" << normPath << "'\n";
        return false;
    }
    return true;
}

// بتنفذ أمر rollback: بترجع الملف لنسخة سابقة مع عمل نسخة احتياطية للوضع الحالي الأول
int cmdRollback(const std::string& rawPath, const std::string& targetArg) {
    if (hasLineBreak(rawPath)) {
        std::cerr << "Error: file path must not contain line breaks\n";
        return 1;
    }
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
    // لو المستخدم عنده ملف بنفس اسم الملف المؤقت، بنوقف فورا عشان ما نمسحهوش بالغلط
    std::string tmpPath = normPath + ".guard_tmp";
    std::error_code tmpEc;
    if (fs::exists(tmpPath, tmpEc)) {
        std::cerr << "Error: temporary file '" << tmpPath
                  << "' already exists, remove it and try again\n";
        return 1;
    }
    if (!validateCommitIds(target, store)) {
        return 1;
    }
    if (!createAutoBackup(normPath, target.number, store)) {
        std::cerr << "Error: could not save a backup, rollback cancelled\n";
        return 1;
    }
    if (!writeFileAtomically(normPath, target, store)) {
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
    if (hasFilter && hasLineBreak(filterFile)) {
        std::cerr << "Error: file path must not contain line breaks\n";
        return 1;
    }
    std::string filterKey = hasFilter ? pathKey(normalizePath(filterFile)) : "";
    int maxN = getMaxCommitNumber();
    int printed = 0;
    for (int n = 1; n <= maxN; ++n) {
        Commit c;
        int st = loadCommitChecked(n, c);
        if (st == 0) {
            continue;
        }
        if (st == 2) {
            std::cerr << "Warning: commit " << n << " is corrupted and was skipped\n";
            continue;
        }
        if (hasFilter && c.filePath != filterKey) {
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
    if (hasLineBreak(rawPath)) {
        std::cerr << "Error: file path must not contain line breaks\n";
        return 1;
    }
    std::string normPath = normalizePath(rawPath);
    std::vector<std::string> fileLines;
    bool finalNewline = false;
    if (!readFileLines(normPath, fileLines, finalNewline)) {
        std::cerr << "Error: cannot open file '" << normPath << "'\n";
        return 1;
    }
    Store store;
    if (!loadStore(store)) {
        return 1;
    }
    std::vector<size_t> currentIds;
    bool allLinesInStore = true;
    for (size_t i = 0; i < fileLines.size(); ++i) {
        size_t id = 0;
        if (!findLineId(store, fileLines[i], id)) {
            allLinesInStore = false;
            break;
        }
        currentIds.push_back(id);
    }
    // بنلف مرة واحدة من الأحدث للأقدم عشان نلاقي آخر commit والمطابق ونحذر عن البايظ مرة واحدة بس
    int maxN = getMaxCommitNumber();
    bool hasLatest = false;
    int latestNum = 0;
    bool hasMatch = false;
    Commit matched;
    std::string fileKey = pathKey(normPath);
    for (int n = maxN; n >= 1; --n) {
        Commit c;
        int st = loadCommitChecked(n, c);
        if (st == 0) {
            continue;
        }
        if (st == 2) {
            std::cerr << "Warning: commit " << n << " is corrupted and was skipped\n";
            continue;
        }
        if (c.filePath != fileKey) {
            continue;
        }
        if (!hasLatest) {
            hasLatest = true;
            latestNum = c.number;
        }
        if (allLinesInStore && !hasMatch &&
            c.lineIds == currentIds && c.finalNewline == finalNewline) {
            hasMatch = true;
            matched = c;
        }
    }
    if (!hasLatest) {
        std::cout << "'" << normPath << "' has no commits yet\n";
        return 0;
    }
    if (hasMatch) {
        std::cout << "Matches commit " << matched.number << " [" << matched.status << "]\n";
        return 0;
    }
    std::cout << "Changed since the last commit (" << latestNum << ")\n";
    return 0;
}

// بتنفذ أمر pin: بتعدل الاسم في السطر التالت بس لـ commit موجود
int cmdPin(const std::string& numArg, const std::string& newName) {
    if (hasLineBreak(newName)) {
        std::cerr << "Error: commit name must not contain line breaks\n";
        return 1;
    }
    int number = 0;
    if (!parseCommitNum(numArg, number)) {
        std::cerr << "Error: '" << numArg << "' is not a valid commit number\n";
        return 1;
    }
    Commit c;
    int st = loadCommitChecked(number, c);
    if (st == 0) {
        std::cerr << "Error: commit " << number << " not found\n";
        return 1;
    }
    if (st == 2) {
        std::cerr << "Error: commit " << number << " is corrupted\n";
        return 1;
    }
    std::string finalName = newName.empty() ? "-" : newName;
    c.name = finalName;
    if (!saveCommit(c)) {
        std::cerr << "Error: cannot write commit file\n";
        return 1;
    }
    std::cout << "Commit " << number << " is now named '" << finalName << "'\n";
    return 0;
}

// بتنفذ أمر show: بتطبع محتوى الـ commit زي ما كان في الملف من غير أي عناوين زيادة
int cmdShow(const std::string& numArg) {
    int number = 0;
    if (!parseCommitNum(numArg, number)) {
        std::cerr << "Error: '" << numArg << "' is not a valid commit number\n";
        return 1;
    }
    Store store;
    if (!loadStore(store)) {
        return 1;
    }
    Commit c;
    int st = loadCommitChecked(number, c);
    if (st == 0) {
        std::cerr << "Error: commit " << number << " not found\n";
        return 1;
    }
    if (st == 2) {
        std::cerr << "Error: commit " << number << " is corrupted\n";
        return 1;
    }
    if (!validateCommitIds(c, store)) {
        return 1;
    }
#ifdef _WIN32
    // بنحول stdout لوضع binary على ويندوز عشان '\n' ما يتحولش لـ "\r\n" ويبوظ ملفات CRLF
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    for (size_t i = 0; i < c.lineIds.size(); ++i) {
        std::cout << store.lines[c.lineIds[i]];
        if (i + 1 < c.lineIds.size() || c.finalNewline) {
            std::cout << '\n';
        }
    }
    return 0;
}

// بتتأكد إن كل أرقام السطور في الـ commit موجودة في المخزن من غير ما تطبع رسالة خطأ
bool commitIdsInRange(const Commit& commit, const Store& store) {
    for (size_t i = 0; i < commit.lineIds.size(); ++i) {
        if (commit.lineIds[i] >= store.lines.size()) {
            return false;
        }
    }
    return true;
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
    std::unordered_map<size_t, bool> uniqueIds;
    for (int n = 1; n <= maxN; ++n) {
        Commit c;
        int st = loadCommitChecked(n, c);
        if (st == 0) {
            continue;
        }
        if (st == 2 || !commitIdsInRange(c, store)) {
            std::cerr << "Warning: commit " << n << " is corrupted and was skipped\n";
            continue;
        }
        commitCount++;
        totalReferenced += c.lineIds.size();
        for (size_t i = 0; i < c.lineIds.size(); ++i) {
            uniqueIds[c.lineIds[i]] = true;
        }
    }
    size_t uniqueStored = uniqueIds.size();
    double savedPercent = 0.0;
    if (totalReferenced > 0) {
        double diff = static_cast<double>(totalReferenced - uniqueStored);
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
