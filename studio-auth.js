const config = window.WORLDFORGE_FIREBASE_CONFIG;
const version = '13.1.0';

try {
  if (!config || !['apiKey', 'authDomain', 'projectId', 'appId'].every(key => config[key])) {
    throw new Error('Firebase authentication is not configured.');
  }
  const base = `https://www.gstatic.com/firebasejs/${version}`;
  const [appSdk, authSdk] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-auth.js`)
  ]);
  const app = appSdk.getApps().length ? appSdk.getApp() : appSdk.initializeApp(config);
  const auth = authSdk.getAuth(app);
  const updateSessionCookie = async user => {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    if (user) {
      const token = await user.getIdToken();
      document.cookie = `wf-studio-session=${encodeURIComponent(token)}; Path=/assets; SameSite=Strict; Max-Age=3600${secure}`;
    } else {
      document.cookie = 'wf-studio-session=; Path=/assets; SameSite=Strict; Max-Age=0';
    }
  };
  authSdk.onIdTokenChanged(auth, user => updateSessionCookie(user).catch(() => {}));
  window.WORLDFORGE_GET_STUDIO_TOKEN = async () => {
    if (!auth.currentUser) throw new Error('Sign in to use WorldForge Studio.');
    return auth.currentUser.getIdToken();
  };
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Authentication check timed out.')), 10000);
    const unsubscribe = authSdk.onAuthStateChanged(auth, async user => {
      clearTimeout(timeout);
      unsubscribe();
      if (user) {
        try {
          await updateSessionCookie(user);
          document.body.style.visibility = 'visible';
          resolve();
        } catch (error) { reject(error); }
      } else {
        location.replace(`/login.html?next=${encodeURIComponent('/studio/')}`);
      }
    }, reject);
  });
} catch (error) {
  document.body.style.visibility = 'visible';
  const notice = document.createElement('p');
  notice.setAttribute('role', 'alert');
  notice.textContent = `Studio sign-in could not be checked: ${error.message}`;
  notice.style.cssText = 'position:fixed;z-index:1000;top:12px;left:12px;right:12px;padding:14px;background:#4b2020;color:white;text-align:center';
  document.body.prepend(notice);
}
