"""Shared semantic labels for PSD imports, the assembly API and the editor."""
import re

PAIRED = {'white':'Белок','iris':'Радужка','upper':'Верхнее веко','lower':'Нижнее веко',
          'closed':'Закрытое веко','pupil':'Зрачок','glint':'Блик','brow':'Бровь',
          'ear':'Ухо','cheek':'Щека','arm':'Рука','leg':'Нога'}
ROLES = {'':'Без роли','face':'Лицо','nose':'Нос','jaw':'Челюсть','neck':'Шея',
         'fringe':'Передние волосы','back':'Затылок','body':'Корпус','mouth':'Сомкнутые губы',
         'inside':'Полость рта','teeth':'Зубы','tongue':'Язык','lip':'Нижняя губа','toplip':'Верхняя губа'}
ROLES.update({s+'.'+r:name+' · '+word for s,word in [('L','лев.'),('R','прав.')] for r,name in PAIRED.items()})

def infer(layer, width):
    if 'role' in layer:
        return layer['role']
    name=layer['name']
    n=re.sub('[^a-zа-яё0-9]+',' ',re.sub(r'([a-z])([A-Z])',r'\1 \2',name).lower()).strip()
    if layer.get('mask_only') or re.search('маск|mask|зажмур|прищур|тревож|сердит|слеза|румян',n):
        return ''
    group=layer.get('group_path','').lower()
    side=re.search(r'\b(left|right|l|r|лев[а-я]*|прав[а-я]*)\b',n+' '+group)
    def paired(key):
        if side:
            return ('L' if side[0].startswith(('l','лев')) else 'R')+'.'+key
        xs=[v[0] for v in layer['vertices']]
        center=(max(xs)+min(xs))/2
        if abs(center-width/2)<width*.025:
            return ''
        return ('L' if center>width/2 else 'R')+'.'+key
    for pattern,role in [
        ('бров|brow','brow'),('блик|glint|highlight','glint'),('зрач|pupil','pupil'),
        ('белок|sclera|eye ?white|^white','white'),('радуж|iris|eyeball','iris'),
        ('closed ?eye|eye ?close|закрыт.*(глаз|веко)|веко.*закрыт','closed'),
        ('нижн.*веко|lower ?lid','lower'),('верхн.*веко|век[аио].*открыт|ресниц|lash|upper ?lid','upper'),
        (r'\bух[оа]|\bуш[ик]|\bear\b','ear'),('щ[её]к|cheek','cheek'),
        (r'рукав|кисть|плечев|предплеч|манжета|\bрука\b|\barm\b|hand|sleeve','arm'),
        (r'бедро|колено|голень|гольф|ботинок|стопа|\bнога\b|\bleg\b|knee|ankle|foot','leg')]:
        if re.search(pattern,n):
            return paired(role)
    for pattern,role in [
        ('ошейник|шейн|шея|neck|collar','neck'),('подбород|челюст|jaw|chin','jaw'),
        (r'\bнос\b|nose','nose'),('волос|пряд|ч[её]лк|hair|bang|fringe|затыло','back' if re.search('затыл|задн|back|rear',n) else 'fringe'),
        ('зуб|teeth','teeth'),('язык|tongue','tongue'),
        ('полость|рот.*открыт|open ?mouth|mouth ?open|mouth ?inside','inside'),
        ('нижн.*губ|губ.*нижн|lower ?lip','lip'),('верхн.*губ|губ.*верхн|upper ?lip','toplip'),
        ('улыб|печаль|надут',''),('губ|рот|mouth|lip','mouth'),
        ('лицо|голов|face|head|скул','face'),('корпус|тело|грудь|body|torso|одежд|худи|свит|юбк','body')]:
        if re.search(pattern,n):
            return role
    return ''

def variant(layer):
    if 'variant' in layer:
        return layer['variant']
    match=re.search(r'(?:^|[_ .-])(normal|rabid)(?:$|[_ .-])',layer['name']+' '+layer.get('group_path',''),re.I)
    return match[1].lower() if match else ''

