# Հաճախորդների առաջացումը Telegram-ի բաց կոդից

**Հոնesty note.** Այս քայլերը կատարում է մարդը կամ CI-ն ունեցող միջավայրը.
այս խմբագրման միջավայրում git ցանցային կլոն/կառուցում չկա։

## Ընդհանուր կանոն

Յուրաքանչյուր ֆորկում փոխվում է ՄԻԱՅՆ՝ անունը, լոգոն/իկոնկաները, գույները,
սերվերի հասցեները (AWENET node-ցանց)։ Լիցենզիան և հեղինակային նշումները մնում են։
Telegram-ի API ID/api_hash-ը չի օգտագործվում։

## Android

```bash
git clone https://github.com/DrKLO/Telegram awenet-android
cd awenet-android
# 1) Պահպանիր LICENSE-ը։ 2) Անվան փոփոխություններ՝ «Telegram» → «AWENET»
#    (strings.xml, applicationId, իկոնկաներ)։
# 3) Ջնջիր դեֆոլտ API_ID/API_HASH օգտագործումը՝ սերվերի հասցեն տա AWENET-ին։
./gradlew assembleDebug
```

## Desktop (Windows/Linux/macOS)

```bash
git clone https://github.com/telegramdesktop/tdesktop awenet-desktop
# փոխիր անունը/իկոնկաները/սերվերի հասցեները, պահպանիր LICENSE-ը
# կառուցման ճշգրիտ հրահանգները՝ վերին մակարդակի docs/ պանակում (official.md)
```

## Web

```bash
git clone https://github.com/morethanwords/tweb awenet-web-k
git clone https://github.com/Ajaxy/telegram-tt awenet-web-a
# երկուսում էլ՝ անուն, լոգո, սերվերի հասցե → AWENET node-ցանց
```

## iOS / TDLib / Bot API Server

Նույն սկզբունքով՝ clone, անվան փոփոխություն, սերվերի հասցե, LICENSE պահպանում,
ապա համապատասխան պլատֆորմի կառուցում։

## Ընդունման չափանիշ (Փուլ 0-ի դարպաս)

Յուրաքանչյուր awenet-* repo-ում՝ README (ինչ/ինչպես կառուցել/ինչպես գործարկել),
LICENSE (բնօրինակից), թեստեր, CI, և կառուցումը իրականում անցնում է CI-ում։
