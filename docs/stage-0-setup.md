# מדריך הקמה לשלב 0

המטרה של שלב 0: כל הרכיבים רצים, נבדקים ונפרסים לענן, גם אם הם עדיין לא עושים כלום. המדריך בנוי לפי הסדר. כל חלק נגמר בבדיקה שאומרת אם הוא עבר.

## חלק א: המחשב שלך

מתקינים את הכלים הבאים ב-Windows:

1. תוכנת Git, מ-git-scm.com. היא מביאה איתה גם את Git Bash, שבו מריצים את הסקריפטים.
2. סביבת Node בגרסה 22, בגרסת LTS, מ-nodejs.org. צריך לפחות 22.18.
3. מנהל החבילות pnpm: פותחים טרמינל ומריצים `corepack enable`.
4. תוכנת Docker Desktop, מ-docker.com.
5. ערכת ‎.NET 10 SDK, מ-dot.net.
6. עורך הקוד VS Code.

בודקים שהכל מותקן:

```bash
git --version
node --version      # v22.18 ומעלה
pnpm --version
docker --version
dotnet --version    # 10.x
```

## חלק ב: הרצה מקומית

פותחים את תיקיית הפרויקט ב-Git Bash ומריצים:

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm lint
dotnet test services/extraction/tests
cp .env.example .env
docker compose up -d --build --wait
bash infra/smoke-test.sh
```

**בדיקה:** הסקריפט האחרון מסתיים בשורה `All checks passed`, ובכתובת http://localhost מופיע דף LabTrack.

הפקודה `pnpm install` יוצרת קובץ בשם `pnpm-lock.yaml`. הוא חייב להיכנס לריפו, כי ה-CI מתקין בדיוק לפיו.

## חלק ג: הריפו ב-GitHub

1. יוצרים ריפו חדש וציבורי בשם `labtrack`, בלי README ובלי קבצים נוספים.
2. מעלים אליו את הקוד:

```bash
git init -b main
git add .
git commit -m "Stage 0: working skeleton"
git remote add origin https://github.com/pinchas-elbaum/labtrack.git
git push -u origin main
```

3. בלשונית Actions מוודאים ששלוש המשימות של CI עברו בירוק.
4. מגינים על הענף הראשי: ב-Settings נכנסים ל-Branches, מוסיפים כלל לענף `main`, מסמנים שחובה לעבור את בדיקות ה-CI לפני מיזוג, ומסמנים שכל שינוי עובר דרך Pull Request.

**בדיקה:** ה-CI ירוק, ואי אפשר לדחוף ישירות לענף הראשי.

## חלק ד: חשבון AWS

עושים את זה פעם אחת, לפי הסדר:

1. **הגנה על החשבון הראשי:** מפעילים אימות דו-שלבי על חשבון ה-root, ומפסיקים לעבוד ממנו.
2. **משתמש לעבודה יומיומית:** ב-IAM Identity Center יוצרים משתמש עם הרשאות AdministratorAccess ואימות דו-שלבי, ונכנסים איתו מעכשיו.
3. **התראת תקציב:** ב-Billing נכנסים ל-Budgets ויוצרים תקציב חודשי של 15 דולר, עם התראה במייל.
4. **אזור:** בוחרים את אזור תל אביב, `il-central-1`, בפינה העליונה של המסוף.

## חלק ה: השרת

1. **הרשאת השרת:** ב-IAM יוצרים תפקיד (Role) לשירות EC2 עם ההרשאה `AmazonSSMManagedInstanceCore`. הוא מאפשר להתחבר לשרת ולפרוס אליו בלי לפתוח פורט SSH.
2. **הקמת השרת:** ב-EC2 מקימים שרת עם ההגדרות האלה:
   - מערכת הפעלה Amazon Linux 2023, בגרסה ל-ARM (arm64).
   - סוג שרת t4g.small. אם הוא לא זמין באזור, בוחרים t3.small, ואז ב-`.github/workflows/deploy.yml` מחליפים את `ubuntu-24.04-arm` ב-`ubuntu-latest`.
   - דיסק gp3 בנפח 20GB, עם הצפנה מסומנת.
   - קבוצת אבטחה שפותחת רק את הפורטים 80 ו-443, בלי 22.
   - התפקיד מסעיף 1, בתור IAM instance profile.
3. **כתובת קבועה:** מקצים Elastic IP ומחברים אותו לשרת.
4. **התחברות:** ב-EC2 בוחרים את השרת, לוחצים Connect ובוחרים Session Manager. מריצים:

```bash
curl -fsSL https://raw.githubusercontent.com/pinchas-elbaum/labtrack/main/infra/server/bootstrap.sh -o bootstrap.sh
sudo bash bootstrap.sh pinchas-elbaum/labtrack
```

5. **דומיין:** קונים דומיין זול, ומוסיפים רשומת A שמצביעה על ה-Elastic IP.
6. **הגדרות השרת:** עורכים את הקובץ `/opt/labtrack/.env`:
   - בשדה `SITE_ADDRESS` כותבים את הדומיין.
   - בכל סיסמה כותבים מחרוזת אקראית וארוכה, מאותיות וספרות בלבד.

## חלק ו: פריסה אוטומטית מ-GitHub

1. **ספק זהויות:** ב-IAM נכנסים ל-Identity providers ומוסיפים ספק OpenID Connect:
   - כתובת: `https://token.actions.githubusercontent.com`
   - Audience: `sts.amazonaws.com`
2. **תפקיד לפריסה:** יוצרים תפקיד עם Custom trust policy. מעתיקים אליו את `infra/aws/deploy-role-trust.json`, ומחליפים את מה שבסוגריים המשולשים. אחר כך מוסיפים לו הרשאה עם התוכן של `infra/aws/deploy-role-policy.json`. ככה התפקיד מוגבל לריפו הזה, לענף הראשי ולשרת הזה בלבד.
3. **משתנים בריפו:** ב-Settings נכנסים ל-Secrets and variables, בוחרים Actions ואז Variables, ומוסיפים:

| משתנה | ערך |
| --- | --- |
| `AWS_REGION` | il-central-1 |
| `AWS_DEPLOY_ROLE_ARN` | ה-ARN של תפקיד הפריסה |
| `EC2_INSTANCE_ID` | המזהה של השרת, מתחיל ב-i- |
| `DEPLOY_ENABLED` | true |

4. **פריסה ראשונה:** דוחפים שינוי כלשהו לענף הראשי. אחרי שה-CI עובר, תהליך Deploy רץ לבד.
5. **אם השרת לא מצליח למשוך את התמונות:** ב-GitHub נכנסים ל-Packages, ובכל אחת מחמש החבילות משנים את ה-visibility ל-public. התמונות לא מכילות סודות.

**בדיקה:** תהליך Deploy ירוק, ובכתובת `https://<הדומיין>` מופיע דף LabTrack עם מנעול תקין בדפדפן.

## חלק ז: בקשות שלוקחות זמן

שולחים את שתיהן עכשיו, כי האישור לוקח זמן:

1. **גישה למודל:** ב-Amazon Bedrock מבקשים גישה למודלי Claude.
2. **שליחת מיילים:** ב-Amazon SES:
   - מאמתים את הדומיין.
   - מבקשים יציאה ממצב ה-sandbox (Request production access).
   - בבקשה מסבירים שמדובר במיילים של קוד התחברות בלבד, ביוזמת המשתמש.

## השער של שלב 0

| סעיף | איך בודקים |
| --- | --- |
| כל הרכיבים קיימים, ולכל שירות בדיקת תקינות | חלק ב עבר |
| פקודה אחת מעלה הכל מקומית | `docker compose up` ואחריו `smoke-test` ירוק |
| בדיקות אוטומטיות על כל שינוי | ה-CI ירוק, והענף הראשי מוגן |
| פריסה אוטומטית | תהליך Deploy ירוק |
| האתר בדומיין עם הצפנה | הדף נפתח ב-https עם מנעול תקין |
| תקציב וגישות | התראת התקציב פעילה, ובקשות Bedrock ו-SES נשלחו |
| קובץ PDF אמיתי | קובץ של כללית, אחרי השחרת פרטים אישיים |
