// Turns the data directory's absolute path into something readable:
// "/Users/x/Library/Mobile Documents/com~apple~CloudDocs/Stuff/Media Logger Data"
// becomes { name: "Media Logger Data", place: "iCloud Drive › Stuff" }.

export interface DataPathDescription {
    name: string;
    place: string;
}

const ICLOUD_MAC = /^\/Users\/[^/]+\/Library\/Mobile Documents\/com~apple~CloudDocs(?=\/|$)/;
const ICLOUD_WINDOWS = /^[A-Za-z]:\\Users\\[^\\]+\\iCloudDrive(?=\\|$)/;
const HOME_MAC = /^\/Users\/[^/]+(?=\/|$)/;
const HOME_WINDOWS = /^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/;

export function describeDataPath(path: string): DataPathDescription {
    if (!path) return { name: '', place: '' };

    let root = '';
    let rest = path;
    const icloud = path.match(ICLOUD_MAC) ?? path.match(ICLOUD_WINDOWS);
    if (icloud) {
        root = 'iCloud Drive';
        rest = path.slice(icloud[0].length);
    } else {
        const home = path.match(HOME_MAC) ?? path.match(HOME_WINDOWS);
        if (home) {
            root = 'Home';
            rest = path.slice(home[0].length);
        }
    }

    const segments = rest.split(/[\\/]+/).filter(Boolean);
    const name = segments.pop() ?? root;
    const place = [root, ...segments].filter(Boolean).join(' › ');
    return { name, place };
}
