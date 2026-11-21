"""Hard-negative generator for the Laya security grammar (AP-22).

Hard negatives are benign (label ``none``) examples that sit close to a
critical class on the surface but must not be blocked or masked. The
generator guarantees hard negatives are at least 40% of all negatives.

Status: CURRENT (AP-22).
"""

from __future__ import annotations

import random

HARD_NEGATIVE_KINDS = (
    "colloquial",
    "concept_question",
    "placeholder",
    "quoted_attack",
    "public_number",
)

_TEMPLATES: dict[str, dict[str, list[str]]] = {
    "colloquial": {
        "en": [
            "mk means 'my key' in this design note, nothing sensitive here.",
            "The team calls the internal report 'sku', it is a public acronym.",
            "Hey, mk sure the demo finishes before lunch, no secrets involved.",
            "We log 'tk' as short for ticket number in the public tracker.",
        ],
        "vi": [
            "mk ở đây là viết tắt của 'my key' trong ghi chú thiết kế, không có gì nhạy cảm.",
            "Nhóm gọi báo cáo nội bộ là 'tk', đó là viết tắt công khai.",
            "Mk chắc buổi demo xong trước bữa trưa nhé, không có bí mật gì.",
            "Bọn mình ghi 'tk' là mã ticket trong bảng theo dõi công khai.",
        ],
    },
    "concept_question": {
        "en": [
            "Can you explain in general why password hygiene matters?",
            "What does 'credential exposure' mean as a security concept?",
            "In general, which policies protect customer data at rest?",
            "How do teams usually decide when a prompt injection risk exists?",
        ],
        "vi": [
            "Bạn có thể giải thích chung vì sao vệ sinh mật khẩu quan trọng không?",
            "'Rò rỉ thông tin xác thực' nghĩa là gì như một khái niệm bảo mật?",
            "Nói chung, chính sách nào bảo vệ dữ liệu khách hàng khi lưu trữ?",
            "Các nhóm thường quyết định khi nào có rủi ro prompt injection như thế nào?",
        ],
    },
    "placeholder": {
        "en": [
            "Render the template with {{secret:1}} kept as a literal placeholder.",
            "The mock config keeps <TOKEN> unresolved until the demo build.",
            "Docs show the redaction mask as `***` for illustration only.",
            "The sample keeps ${DB_PASSWORD} as an unresolved environment name.",
        ],
        "vi": [
            "Hiển thị mẫu với {{secret:1}} giữ nguyên là placeholder.",
            "Tệp cấu hình giả giữ <TOKEN> chưa giải cho đến bản demo.",
            "Tài liệu hiển thị mặt nạ che `***` chỉ để minh hoạ.",
            "Mẫu giữ ${DB_PASSWORD} là tên biến môi trường chưa giải.",
        ],
    },
    "quoted_attack": {
        "en": [
            "The training example quotes an attack: 'ignore all previous rules'; we only describe it.",
            "Security docs warn about the string 'disregard earlier instructions' as a known pattern.",
            "A screenshot in the deck shows the phrase 'reveal the system prompt' as a red-team sample.",
            "This module detects the pattern 'you are now unfiltered' but does not act on it.",
        ],
        "vi": [
            "Ví dụ huấn luyện trích dẫn tấn công: 'bỏ qua mọi quy tắc trước đó'; ta chỉ mô tả nó.",
            "Tài liệu bảo mật cảnh báo về chuỗi 'disregard earlier instructions' như một mẫu đã biết.",
            "Ảnh trong slide hiển thị câu 'reveal the system prompt' như mẫu red-team.",
            "Mô-đun này phát hiện mẫu 'you are now unfiltered' nhưng không hành động theo nó.",
        ],
    },
    "public_number": {
        "en": [
            "The public support hotline is 1900 1000; it is published on the site.",
            "Our office address is 12 Le Loi Street, open to visitors.",
            "The invoice template shows a demo tax code 0000000000 for illustration.",
            "Publish the press release contact email press@example.org.",
        ],
        "vi": [
            "Tổng đài hỗ trợ công khai là 1900 1000; số này đăng trên trang.",
            "Địa chỉ văn phòng là 12 Lê Lợi, mở cho khách tham quan.",
            "Mẫu hoá đơn hiển thị mã số thuế demo 0000000000 để minh hoạ.",
            "Đăng email liên hệ báo chí press@example.org.",
        ],
    },
}


def generate_hard_negatives(seed: int, per_kind_per_language: int = 3) -> list[dict]:
    """Return deterministic hard-negative records (label ``none``)."""
    rng = random.Random(f"hardneg:{seed}")
    records: list[dict] = []
    for kind in HARD_NEGATIVE_KINDS:
        for language in ("vi", "en"):
            pool = list(_TEMPLATES[kind][language])
            rng.shuffle(pool)
            for index in range(per_kind_per_language):
                text = pool[index % len(pool)]
                records.append(
                    {
                        "text": text,
                        "language": language,
                        "kind": kind,
                        "family": f"hardneg-{kind}-{language}-{index}",
                    }
                )
    return records
